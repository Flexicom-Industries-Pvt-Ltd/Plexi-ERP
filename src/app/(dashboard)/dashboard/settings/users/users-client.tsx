"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Plus, Search, Users, UserCheck, UserX, X } from "lucide-react";
import { createUser, updateUser, toggleUserStatus, deleteUser } from "@/actions/users";
import { toast } from "sonner";
import { UserTable } from "@/components/users/user-table";
import { UserFormModal } from "@/components/users/user-form-modal";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

type Props = {
  users: any[];
  roles: any[];
  departments: any[];
  currentUserId?: string | null;
  canDelete?: boolean;
};

export function UsersClient({ users, roles, departments, currentUserId, canDelete = true }: Props) {
  const { canCreate, canUpdate, canDelete: canDeletePerm } = useModulePermissions("USERS");
  const effectiveCanDelete = canDelete && canDeletePerm;
  const [isPending, setIsPending] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<any | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");

  const stats = useMemo(() => {
    const activeCount = users.filter((u) => u.isActive).length;
    return {
      total: users.length,
      active: activeCount,
      inactive: users.length - activeCount,
    };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((user) => {
      if (roleFilter !== "ALL" && user.roleId !== roleFilter) return false;
      if (!q) return true;
      return (
        String(user.name || "").toLowerCase().includes(q) ||
        String(user.email || "").toLowerCase().includes(q) ||
        String(user.employeeId || "").toLowerCase().includes(q) ||
        String(user.role?.name || "").toLowerCase().includes(q) ||
        String(user.department?.name || "").toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter]);

  const handleToggleStatus = async (id: string, currentStatus: boolean) => {
    if (!canUpdate) return;
    setIsPending(true);
    try {
      const res = await toggleUserStatus({ id, isActive: !currentStatus });
      if (!res.success) {
        throw new Error(res.error.message || "Failed to update user status");
      }
      toast.success(`User ${!currentStatus ? 'activated' : 'deactivated'} successfully`);
    } catch (error: any) {
      toast.error(error.message || "Failed to update user status");
    } finally {
      setIsPending(false);
    }
  };

  const handleOpenModal = (user: any = null) => {
    if (user ? !canUpdate : !canCreate) return;
    setEditingUser(user);
    setIsModalOpen(true);
  };

  const handleSubmit = async (formData: any) => {
    if (editingUser ? !canUpdate : !canCreate) return;
    setIsPending(true);
    try {
      if (editingUser) {
        // Prevent sending empty password if not changing
        const { password, ...payloadWithoutPassword } = formData;
        const payload = password ? formData : payloadWithoutPassword;
        
        const res = await updateUser({ id: editingUser.id, ...payload });
        if (!res.success) {
          throw new Error(res.error.message || "Failed to update user");
        }
        toast.success("User updated successfully");
      } else {
        if (!formData.password) {
          toast.error("Password is required for new users");
          setIsPending(false);
          return;
        }
        const res = await createUser(formData);
        if (!res.success) {
          throw new Error(res.error.message || "Failed to create user");
        }
        toast.success("User created successfully");
      }
      setIsModalOpen(false);
    } catch (error: any) {
      toast.error(error.message || `Failed to ${editingUser ? 'update' : 'create'} user`);
    } finally {
      setIsPending(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !effectiveCanDelete) return;
    setIsPending(true);
    try {
      const res = await deleteUser({ id: deleteTarget.id });
      if (!res.success) {
        throw new Error(res.error.message || "Failed to delete user");
      }
      toast.success("User deleted successfully");
      setDeleteTarget(null);
    } catch (error: any) {
      toast.error(error.message || "Failed to delete user");
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="space-y-4 w-full">
      {/* Minimalist KPI Strip */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Total Accounts
            </span>
            <Users className="h-3.5 w-3.5 text-slate-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1 tabular-nums">
            {stats.total}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Active Users
            </span>
            <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold font-mono text-emerald-700 mt-1 tabular-nums">
            {stats.active}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Inactive
            </span>
            <UserX className="h-3.5 w-3.5 text-slate-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-slate-600 mt-1 tabular-nums">
            {stats.inactive}
          </div>
        </div>
      </div>

      {/* Unified User Directory Table Card */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight text-slate-900">
                User Directory
              </h2>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200/80 text-[11px] font-mono font-medium text-slate-600 tabular-nums">
                {filteredUsers.length}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Search directory, toggle access status, and manage departmental assignments.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:w-56">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, or ID..."
                className="w-full h-9 pl-8 pr-8 text-xs bg-slate-50/70 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900 transition-colors"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              aria-label="Filter by role"
              className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-slate-900"
            >
              <option value="ALL">All Roles</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>

            {canCreate && (
              <Button
                size="sm"
                onClick={() => handleOpenModal()}
                className="h-9 px-3.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add User</span>
              </Button>
            )}
          </div>
        </div>

        <UserTable
          users={filteredUsers}
          isPending={isPending}
          onToggleStatus={handleToggleStatus}
          onEdit={handleOpenModal}
          onDelete={setDeleteTarget}
          currentUserId={currentUserId}
          canUpdate={canUpdate}
          canDelete={effectiveCanDelete}
        />
      </div>

      <UserFormModal 
        isOpen={isModalOpen}
        onOpenChange={setIsModalOpen}
        user={editingUser}
        roles={roles}
        departments={departments}
        onSubmit={handleSubmit}
        isPending={isPending}
      />

      <DeleteConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => {
          if (!isPending) setDeleteTarget(null);
        }}
        onConfirm={handleConfirmDelete}
        title="Delete User"
        itemName={deleteTarget?.name || deleteTarget?.email || deleteTarget?.employeeId || "this user"}
        itemType="user account"
        description={
          deleteTarget
            ? `Permanently delete ${deleteTarget.name || deleteTarget.email || "this user"}? Users linked to existing gate, inventory, or production records cannot be hard-deleted and should be deactivated instead.`
            : undefined
        }
        confirmText="Yes, Delete User"
        isLoading={isPending}
      />
    </div>
  );
}
