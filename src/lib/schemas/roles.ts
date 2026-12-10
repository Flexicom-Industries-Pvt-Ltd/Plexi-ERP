import { z } from "zod";
import { ACTIVE_MODULE_VALUES } from "@/lib/rbac-modules";

export const RolePermissionSchema = z.object({
  module: z.enum(ACTIVE_MODULE_VALUES),
  canCreate: z.boolean(),
  canRead: z.boolean(),
  canUpdate: z.boolean(),
  canDelete: z.boolean(),
});

export const CreateRoleSchema = z.object({
  name: z.string().min(1, "Role name is required"),
  description: z.string().optional(),
  canUploadPhoto: z.boolean().default(false),
  canCapturePhoto: z.boolean().default(true),
  canUnlockTimeSlots: z.boolean().default(false),
  permissions: z.array(RolePermissionSchema),
});

export const UpdateRoleSchema = CreateRoleSchema.extend({
  id: z.string(),
});

export const DeleteRoleSchema = z.object({
  id: z.string(),
});
