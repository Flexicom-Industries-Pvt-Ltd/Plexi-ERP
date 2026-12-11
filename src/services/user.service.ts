import { db } from "@/lib/db";
import { withTransaction } from "@/lib/transaction";
import { Module } from "@/generated/prisma";
import bcrypt from "bcryptjs";
import { parsePaginationParams, createPaginationMeta, PaginationMeta } from "@/lib/pagination";
import { ApiError, NotFoundError } from "@/lib/exceptions";
import { invalidateAuthUserCache } from "@/lib/auth-user-cache";
import { isSuperAdminRole } from "@/lib/rbac-utils";

export interface ListUsersQuery {
  search?: string | null;
  roleId?: string | null;
  departmentId?: string | null;
  isActive?: boolean | string | null;
  page?: number | string | null;
  limit?: number | string | null;
}

export interface UserListResult {
  users: any[];
  meta?: PaginationMeta;
}

export interface CreateUserInput {
  name?: string;
  email?: string;
  password?: string;
  employeeId?: string;
  roleId?: string;
  departmentId?: string;
  phone?: string;
}

export interface UpdateUserInput {
  name?: string;
  email?: string;
  password?: string;
  employeeId?: string;
  roleId?: string;
  departmentId?: string;
  phone?: string;
  isActive?: boolean;
}

export class UserService {
  /**
   * List users with filtering, sorting, and pagination.
   */
  static async listUsers(
    query: ListUsersQuery = {},
    options: { paginate?: boolean } = {}
  ): Promise<UserListResult> {
    const { search, roleId, departmentId, isActive } = query;

    const where: Record<string, unknown> = {};

    if (roleId) where.roleId = roleId;
    if (departmentId) where.departmentId = departmentId;

    if (isActive !== undefined && isActive !== null && isActive !== "") {
      where.isActive = typeof isActive === "string" ? isActive === "true" : Boolean(isActive);
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { employeeId: { contains: search, mode: "insensitive" } },
        { phone: { contains: search, mode: "insensitive" } },
      ];
    }

    const { page, limit, skip, take, isPaginated } = parsePaginationParams(
      { page: query.page, limit: query.limit },
      { defaultLimit: 50, maxLimit: 200 }
    );

    const shouldPaginate = options.paginate || isPaginated;

    const [rawUsers, total] = await Promise.all([
      db.user.findMany({
        where,
        orderBy: { name: "asc" },
        include: {
          role: true,
          department: true,
        },
        ...(shouldPaginate ? { skip, take } : {}),
      }),
      db.user.count({ where }),
    ]);

    // Sanitize passwords
    const users = rawUsers.map((u: any) => {
      const { password, ...sanitized } = u;
      return sanitized;
    });

    return {
      users,
      ...(shouldPaginate ? { meta: createPaginationMeta(total, page, limit) } : {}),
    };
  }

  /**
   * Get single user by ID including role permissions and department.
   */
  static async getUserById(id: string) {
    const user = await db.user.findUnique({
      where: { id },
      include: {
        role: {
          include: {
            permissions: true,
          },
        },
        department: true,
      },
    });

    if (!user) return null;

    const { password, ...userWithoutPassword } = user;
    return userWithoutPassword;
  }

  /**
   * Create a new user with password hashing and transaction logging.
   */
  private static async assertCanManageTargetRole(
    roleId: string | undefined | null,
    actorIsSuperAdmin: boolean
  ) {
    if (actorIsSuperAdmin || !roleId) return;
    const role = await db.role.findUnique({
      where: { id: roleId },
      select: { name: true },
    });
    if (role && isSuperAdminRole(role.name)) {
      throw new ApiError(
        "Only a Super Administrator can assign a Super Admin role.",
        403,
        "PRIVILEGE_ESCALATION_FORBIDDEN"
      );
    }
  }

  static async createUser(
    data: CreateUserInput,
    options?: { actorIsSuperAdmin?: boolean }
  ) {
    const cleanOpt = (v: unknown) => (typeof v === "string" && v.trim().length > 0 ? v.trim() : null);
    const normalizedEmployeeId = cleanOpt(data.employeeId);
    const normalizedEmail = cleanOpt(data.email);
    const normalizedRoleId = cleanOpt(data.roleId);
    const normalizedDepartmentId = cleanOpt(data.departmentId);
    const normalizedPhone = cleanOpt(data.phone);

    if (options && !options.actorIsSuperAdmin) {
      await UserService.assertCanManageTargetRole(normalizedRoleId ?? undefined, false);
    }

    if (normalizedEmail) {
      const existingEmail = await db.user.findUnique({ where: { email: normalizedEmail } });
      if (existingEmail) throw new Error("A user with this email already exists.");
    }

    if (normalizedEmployeeId) {
      const existingEmp = await db.user.findUnique({ where: { employeeId: normalizedEmployeeId } });
      if (existingEmp) throw new Error("A user with this Employee ID already exists.");
    }

    let passwordHash: string | null = null;
    if (data.password) {
      passwordHash = await bcrypt.hash(data.password, 10);
    }

    const userData: Record<string, unknown> = {
      ...data,
      ...(data.email !== undefined && { email: normalizedEmail }),
      ...(data.employeeId !== undefined && { employeeId: normalizedEmployeeId }),
      ...(data.roleId !== undefined && { roleId: normalizedRoleId }),
      ...(data.departmentId !== undefined && { departmentId: normalizedDepartmentId }),
      ...(data.phone !== undefined && { phone: normalizedPhone }),
    };
    if (passwordHash) {
      userData.password = passwordHash;
    } else {
      delete userData.password;
    }

    const result = await withTransaction(
      {
        action: "CREATE_USER",
        module: Module.USERS,
        newValues: {
          email: data.email,
          roleId: data.roleId,
          departmentId: data.departmentId,
          employeeId: data.employeeId,
        },
      },
      async (tx) => {
        const user = await tx.user.create({
          data: userData as any,
          include: {
            role: true,
            department: true,
          },
        });
        const { password, ...userWithoutPassword } = user;
        return userWithoutPassword;
      }
    );

    return result;
  }

  /**
   * Update existing user details or password.
   */
  static async updateUser(
    id: string,
    updateData: UpdateUserInput,
    options?: { actorIsSuperAdmin?: boolean }
  ) {
    const oldUser = await db.user.findUnique({
      where: { id },
      include: { role: { select: { name: true } } },
    });
    if (!oldUser) throw new Error("User not found.");

    if (options && !options.actorIsSuperAdmin) {
      if (isSuperAdminRole(oldUser.role?.name)) {
        throw new ApiError(
          "Only a Super Administrator can modify a Super Admin account.",
          403,
          "PRIVILEGE_ESCALATION_FORBIDDEN"
        );
      }
      await UserService.assertCanManageTargetRole(updateData.roleId, false);
    }

    const cleanOpt = (v: unknown) => (typeof v === "string" && v.trim().length > 0 ? v.trim() : null);
    const normalizedEmployeeId = updateData.employeeId !== undefined ? cleanOpt(updateData.employeeId) : undefined;
    const normalizedEmail = updateData.email !== undefined ? cleanOpt(updateData.email) : undefined;
    const normalizedRoleId = updateData.roleId !== undefined ? cleanOpt(updateData.roleId) : undefined;
    const normalizedDepartmentId = updateData.departmentId !== undefined ? cleanOpt(updateData.departmentId) : undefined;
    const normalizedPhone = updateData.phone !== undefined ? cleanOpt(updateData.phone) : undefined;

    if (normalizedEmail && normalizedEmail !== oldUser.email) {
      const existingEmail = await db.user.findUnique({ where: { email: normalizedEmail } });
      if (existingEmail) throw new Error("A user with this email already exists.");
    }

    if (normalizedEmployeeId && normalizedEmployeeId !== oldUser.employeeId) {
      const existingEmp = await db.user.findUnique({ where: { employeeId: normalizedEmployeeId } });
      if (existingEmp) throw new Error("A user with this Employee ID already exists.");
    }

    const userPayload: Record<string, unknown> = {
      ...updateData,
      ...(normalizedEmail !== undefined && { email: normalizedEmail }),
      ...(normalizedEmployeeId !== undefined && { employeeId: normalizedEmployeeId }),
      ...(normalizedRoleId !== undefined && { roleId: normalizedRoleId }),
      ...(normalizedDepartmentId !== undefined && { departmentId: normalizedDepartmentId }),
      ...(normalizedPhone !== undefined && { phone: normalizedPhone }),
    };

    if (updateData.password && updateData.password.trim() !== "") {
      userPayload.password = await bcrypt.hash(updateData.password, 10);
    } else {
      delete userPayload.password;
    }

    const result = await withTransaction(
      {
        action: "UPDATE_USER",
        module: Module.USERS,
        oldValues: { email: oldUser.email, roleId: oldUser.roleId, departmentId: oldUser.departmentId },
        newValues: { email: updateData.email, roleId: updateData.roleId, departmentId: updateData.departmentId },
      },
      async (tx) => {
        const updatedUser = await tx.user.update({
          where: { id },
          data: userPayload as any,
          include: {
            role: true,
            department: true,
          },
        });
        const { password, ...userWithoutPassword } = updatedUser;
        return userWithoutPassword;
      }
    );

    invalidateAuthUserCache(id);
    return result;
  }

  /**
   * Toggle user active status.
   */
  static async toggleStatus(
    id: string,
    isActive: boolean,
    options?: { actorIsSuperAdmin?: boolean }
  ) {
    const oldUser = await db.user.findUnique({
      where: { id },
      include: { role: { select: { name: true } } },
    });
    if (!oldUser) throw new NotFoundError("User not found.");

    if (options && !options.actorIsSuperAdmin && isSuperAdminRole(oldUser.role?.name)) {
      throw new ApiError(
        "Only a Super Administrator can enable or deactivate a Super Admin account.",
        403,
        "PRIVILEGE_ESCALATION_FORBIDDEN"
      );
    }

    const result = await withTransaction(
      {
        action: "TOGGLE_USER_STATUS",
        module: Module.USERS,
        entityId: id,
        oldValues: { id, isActive: oldUser.isActive },
        newValues: { id, isActive },
      },
      async (tx) => {
        const updated = await tx.user.update({
          where: { id },
          data: { isActive },
          include: { role: true, department: true },
        });
        const { password, ...userWithoutPassword } = updated;
        return userWithoutPassword;
      }
    );

    invalidateAuthUserCache(id);
    return result;
  }

  /**
   * Delete a user permanently if safety and referential-integrity checks pass.
   */
  static async deleteUser(
    id: string,
    actorId?: string,
    options?: { actorIsSuperAdmin?: boolean }
  ) {
    const user = await db.user.findUnique({
      where: { id },
      include: { role: true },
    });

    if (!user) {
      throw new NotFoundError("User not found.");
    }

    if (options && !options.actorIsSuperAdmin && isSuperAdminRole(user.role?.name)) {
      throw new ApiError(
        "Only a Super Administrator can delete a Super Admin account.",
        403,
        "PRIVILEGE_ESCALATION_FORBIDDEN"
      );
    }

    if (actorId && actorId === id) {
      throw new ApiError(
        "You cannot delete your own account.",
        400,
        "SELF_DELETE_FORBIDDEN"
      );
    }

    if (user.isActive && isSuperAdminRole(user.role?.name)) {
      const otherActiveRoleUsers = await db.user.findMany({
        where: {
          id: { not: id },
          isActive: true,
          roleId: { not: null },
        },
        select: {
          id: true,
          role: { select: { name: true } },
        },
      });

      const hasAnotherActiveSuperAdmin = (otherActiveRoleUsers || []).some((u) =>
        isSuperAdminRole(u.role?.name)
      );

      if (!hasAnotherActiveSuperAdmin) {
        throw new ApiError(
          "Cannot delete the last active Super Admin account.",
          400,
          "LAST_SUPER_ADMIN"
        );
      }
    }

    try {
      const result = await withTransaction(
        {
          action: "DELETE_USER",
          module: Module.USERS,
          entityId: id,
          oldValues: {
            id,
            email: user.email,
            name: user.name,
            employeeId: user.employeeId,
            roleName: user.role?.name ?? null,
          },
        },
        async (tx) => {
          await tx.user.delete({ where: { id } });
          return { success: true, id };
        }
      );

      invalidateAuthUserCache(id);
      return result;
    } catch (error: any) {
      const isForeignKeyViolation =
        error?.code === "P2003" ||
        (typeof error?.message === "string" &&
          error.message.toLowerCase().includes("foreign key constraint"));

      if (isForeignKeyViolation) {
        throw new ApiError(
          "Cannot permanently delete this user because they have existing ERP records (such as gate entries, inventory, or production logs). Deactivate their account instead to preserve audit history.",
          409,
          "USER_HAS_RECORDS"
        );
      }

      throw error;
    }
  }
}
