"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Plus,
  Search,
  Shield,
  Trash2,
  Edit2,
  Camera,
  Upload,
  AlertCircle,
  Unlock,
  Ban,
  X,
} from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { createRole, updateRole, deleteRole } from "@/actions/roles";
import { z } from "zod";
import { RolePermissionSchema } from "@/lib/schemas/roles";
import { ACTIVE_RBAC_MODULES, RbacModuleDefinition } from "@/lib/rbac-modules";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";

const MODULE_META_MAP = new Map<string, RbacModuleDefinition>(
  ACTIVE_RBAC_MODULES.map((m) => [m.module, m])
);

type RolePermissionInput = z.infer<typeof RolePermissionSchema>;

type Props = {
  roles: any[];
  modules: string[];
};

export function RolesClient({ roles, modules }: Props) {
  const { canCreate, canUpdate, canDelete } = useModulePermissions("SETTINGS");
  const showActionsColumn = canUpdate || canDelete;
  const [isPending, setIsPending] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<any | null>(null);
  const [search, setSearch] = useState("");

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  
  // Form State
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [canUploadPhoto, setCanUploadPhoto] = useState(false);
  const [canCapturePhoto, setCanCapturePhoto] = useState(true);
  const [canUnlockTimeSlots, setCanUnlockTimeSlots] = useState(false);
  const [permissions, setPermissions] = useState<Record<string, { canRead: boolean; canCreate: boolean; canUpdate: boolean; canDelete: boolean }>>({});

  const handleOpenDialog = (role?: any) => {
    if (role ? !canUpdate : !canCreate) return;
    if (role) {
      setEditingRole(role);
      setName(role.name);
      setDescription(role.description || "");
      setCanUploadPhoto(role.canUploadPhoto || false);
      setCanCapturePhoto(role.canCapturePhoto ?? true);
      setCanUnlockTimeSlots(role.canUnlockTimeSlots || false);
      
      const perms: any = {};
      modules.forEach(m => {
        const rp = role.permissions.find((p: any) => p.module === m);
        perms[m] = {
          canRead: rp?.canRead || false,
          canCreate: rp?.canCreate || false,
          canUpdate: rp?.canUpdate || false,
          canDelete: rp?.canDelete || false,
        };
      });
      setPermissions(perms);
    } else {
      setEditingRole(null);
      setName("");
      setDescription("");
      setCanUploadPhoto(false);
      setCanCapturePhoto(true);
      setCanUnlockTimeSlots(false);
      
      const perms: any = {};
      modules.forEach(m => {
        perms[m] = { canRead: false, canCreate: false, canUpdate: false, canDelete: false };
      });
      setPermissions(perms);
    }
    setIsDialogOpen(true);
  };

  const handleCheckboxChange = (module: string, action: "canRead" | "canCreate" | "canUpdate" | "canDelete", checked: boolean) => {
    setPermissions(prev => ({
      ...prev,
      [module]: {
        ...prev[module],
        [action]: checked,
      }
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingRole ? !canUpdate : !canCreate) return;
    setIsPending(true);

    try {
      const permissionsArray: RolePermissionInput[] = Object.entries(permissions).map(([module, perms]) => ({
        module: module as any,
        canRead: perms.canRead,
        canCreate: perms.canCreate,
        canUpdate: perms.canUpdate,
        canDelete: perms.canDelete,
      }));

      if (editingRole) {
        const res = await updateRole({
          id: editingRole.id,
          name,
          description,
          canUploadPhoto,
          canCapturePhoto,
          canUnlockTimeSlots,
          permissions: permissionsArray,
        });
        if (res.success) {
          toast.success("Role updated successfully");
          setIsDialogOpen(false);
        } else {
          toast.error(res.error.message);
        }
      } else {
        const res = await createRole({
          name,
          description,
          canUploadPhoto,
          canCapturePhoto,
          canUnlockTimeSlots,
          permissions: permissionsArray,
        });
        if (res.success) {
          toast.success("Role created successfully");
          setIsDialogOpen(false);
        } else {
          toast.error(res.error.message);
        }
      }
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setIsPending(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !canDelete) return;
    setIsPending(true);
    try {
      const res = await deleteRole({ id: deleteTarget.id });
      if (res.success) {
        toast.success("Role deleted successfully");
        setDeleteTarget(null);
      } else {
        toast.error(res.error.message);
      }
    } catch {
      toast.error("Failed to delete role");
    } finally {
      setIsPending(false);
    }
  };

  const filteredRoles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter(
      (r) =>
        String(r.name || "").toLowerCase().includes(q) ||
        String(r.description || "").toLowerCase().includes(q)
    );
  }, [roles, search]);

  return (
    <>
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight text-slate-900">
                System Roles
              </h2>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200/80 text-[11px] font-mono font-medium text-slate-600 tabular-nums">
                {filteredRoles.length}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Configure RBAC roles, evidence capture policies, and module-level access permissions.
            </p>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-56">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search roles..."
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

            {canCreate && (
              <Button
                size="sm"
                onClick={() => handleOpenDialog()}
                className="h-9 px-3.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg gap-1.5 shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Role</span>
              </Button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-slate-50/80">
              <TableRow className="hover:bg-transparent border-slate-200">
                <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 pl-5 py-2.5">
                  Role
                </TableHead>
                <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 py-2.5">
                  Description
                </TableHead>
                <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 py-2.5">
                  Media &amp; Override Policy
                </TableHead>
                <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 py-2.5">
                  Coverage
                </TableHead>
                <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 py-2.5">
                  Users
                </TableHead>
                {showActionsColumn && (
                  <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 text-right pr-5 py-2.5">
                    Actions
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody className="divide-y divide-slate-100">
              {filteredRoles.length === 0 && (
                <TableRow>
                  <TableCell colSpan={showActionsColumn ? 6 : 5} className="text-center text-slate-500 py-12 text-xs">
                    No roles found.
                  </TableCell>
                </TableRow>
              )}
              {filteredRoles.map((role) => {
                const enabledModules = (role.permissions || []).filter(
                  (p: any) => p.canRead || p.canCreate || p.canUpdate || p.canDelete
                ).length;

                return (
                  <TableRow
                    key={role.id}
                    className="border-slate-100 hover:bg-slate-50/70 transition-colors"
                  >
                    <TableCell className="pl-5 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="h-7 w-7 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                          <Shield className="w-3.5 h-3.5 text-slate-700" />
                        </div>
                        <span className="font-semibold text-sm text-slate-900">
                          {role.name}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="py-3 text-xs text-slate-500 max-w-xs truncate">
                      {role.description || "—"}
                    </TableCell>
                    <TableCell className="py-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {role.canUploadPhoto && role.canCapturePhoto ? (
                          <Badge
                            variant="outline"
                            className="rounded-md text-[11px] font-medium bg-slate-50 text-slate-700 border-slate-200 gap-1"
                          >
                            <Camera className="w-3 h-3 text-slate-500" />
                            <span>Camera + Upload</span>
                          </Badge>
                        ) : role.canCapturePhoto ? (
                          <Badge
                            variant="outline"
                            className="rounded-md text-[11px] font-medium bg-sky-50 text-sky-700 border-sky-200/80 gap-1"
                          >
                            <Camera className="w-3 h-3" />
                            <span>Live Camera</span>
                          </Badge>
                        ) : role.canUploadPhoto ? (
                          <Badge
                            variant="outline"
                            className="rounded-md text-[11px] font-medium bg-violet-50 text-violet-700 border-violet-200/80 gap-1"
                          >
                            <Upload className="w-3 h-3" />
                            <span>Upload Only</span>
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="rounded-md text-[11px] font-medium bg-rose-50 text-rose-700 border-rose-200/80 gap-1"
                          >
                            <Ban className="w-3 h-3" />
                            <span>No Media</span>
                          </Badge>
                        )}
                        {role.canUnlockTimeSlots && (
                          <Badge
                            variant="outline"
                            className="rounded-md text-[11px] font-medium bg-emerald-50 text-emerald-700 border-emerald-200/80 gap-1"
                          >
                            <Unlock className="w-3 h-3" />
                            <span>Slot Unlock</span>
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="py-3">
                      <span className="font-mono text-[11px] text-slate-600 bg-slate-100 border border-slate-200/70 px-2 py-0.5 rounded-md">
                        {enabledModules} / {modules.length} modules
                      </span>
                    </TableCell>
                    <TableCell className="py-3">
                      <span className="font-mono text-xs font-medium text-slate-700 tabular-nums">
                        {role._count?.users || 0}
                      </span>
                    </TableCell>
                    {showActionsColumn && (
                      <TableCell className="text-right pr-5 py-3">
                        <div className="inline-flex items-center justify-end gap-1">
                          {canUpdate && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                              onClick={() => handleOpenDialog(role)}
                              title="Edit role permissions"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                          {canDelete && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md disabled:opacity-30 cursor-pointer"
                              onClick={() => setDeleteTarget({ id: role.id, name: role.name })}
                              disabled={isPending || role._count?.users > 0}
                              title={
                                role._count?.users > 0
                                  ? "Cannot delete role with assigned users"
                                  : "Delete role"
                              }
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </div>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="sm:max-w-2xl md:max-w-3xl max-h-[90dvh] flex flex-col gap-0 p-0 overflow-hidden">
          <DialogHeader className="px-6 pt-5 pb-4 pr-12 border-b border-slate-200 shrink-0">
            <DialogTitle>{editingRole ? "Edit Role" : "Create New Role"}</DialogTitle>
            <DialogDescription>
              Define evidence photo policies and module-level permissions for this role.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <fieldset
              disabled={editingRole ? !canUpdate : !canCreate}
              className="contents"
            >
            <div
              data-testid="role-modal-scroll-body"
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 py-4 space-y-4"
            >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="name">Role Name</Label>
                <Input 
                  id="name" 
                  value={name} 
                  onChange={(e) => setName(e.target.value)} 
                  placeholder="e.g. Production Manager"
                  required 
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="description">Description</Label>
                <Input 
                  id="description" 
                  value={description} 
                  onChange={(e) => setDescription(e.target.value)} 
                  placeholder="Brief role responsibilities"
                />
              </div>
            </div>

            {/* Evidence Photo & Operational Override Policy (RBAC) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
              <div>
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <Shield className="h-3.5 w-3.5 text-slate-700" />
                  <span>Evidence Media & Operational Policies</span>
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Control photo evidence capabilities and expired time slot unlock authority across factory modules.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                {/* 1. Device File Upload */}
                <label className="flex items-start gap-2.5 p-2.5 bg-white rounded-lg border border-slate-200 hover:border-slate-300 transition-colors cursor-pointer shadow-2xs">
                  <Checkbox
                    id="canUploadPhoto"
                    checked={canUploadPhoto}
                    onCheckedChange={(c) => setCanUploadPhoto(!!c)}
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                      <Upload className="h-3.5 w-3.5 text-purple-600" />
                      Allow File Upload
                    </span>
                    <p className="text-[10px] text-slate-500 leading-tight">
                      Upload photos from disk or gallery (Supervisors/Managers).
                    </p>
                  </div>
                </label>

                {/* 2. Live Camera Capture */}
                <label className="flex items-start gap-2.5 p-2.5 bg-white rounded-lg border border-slate-200 hover:border-slate-300 transition-colors cursor-pointer shadow-2xs">
                  <Checkbox
                    id="canCapturePhoto"
                    checked={canCapturePhoto}
                    onCheckedChange={(c) => setCanCapturePhoto(!!c)}
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                      <Camera className="h-3.5 w-3.5 text-blue-600" />
                      Allow Live Camera
                    </span>
                    <p className="text-[10px] text-slate-500 leading-tight">
                      Take live photos at machine (Audited Operator presence).
                    </p>
                  </div>
                </label>

                {/* 3. Time Slot Override / Unlock */}
                <label className="flex items-start gap-2.5 p-2.5 bg-white rounded-lg border border-slate-200 hover:border-slate-300 transition-colors cursor-pointer shadow-2xs">
                  <Checkbox
                    id="canUnlockTimeSlots"
                    checked={canUnlockTimeSlots}
                    onCheckedChange={(c) => setCanUnlockTimeSlots(!!c)}
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                      <Unlock className="h-3.5 w-3.5 text-emerald-600" />
                      Unlock Time Slots
                    </span>
                    <p className="text-[10px] text-slate-500 leading-tight">
                      Override & unlock expired slots globally for everyone.
                    </p>
                  </div>
                </label>
              </div>

              {!canUploadPhoto && !canCapturePhoto && (
                <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-[11px] flex items-center gap-2">
                  <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                  <span>
                    <strong>Notice:</strong> Both photo options are disabled. Users with this role cannot attach photos.
                  </span>
                </div>
              )}
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 flex items-center justify-between gap-2">
                <span className="font-semibold text-xs text-slate-800 uppercase tracking-wider">
                  Active Module Permissions ({modules.length})
                </span>
                <span className="text-[11px] text-slate-500">
                  Valvomatic &amp; Convertex are governed independently
                </span>
              </div>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-slate-50/70">
                    <TableRow>
                      <TableHead className="text-xs">Module</TableHead>
                      <TableHead className="text-center w-16 text-xs">Read</TableHead>
                      <TableHead className="text-center w-16 text-xs">Create</TableHead>
                      <TableHead className="text-center w-16 text-xs">Update</TableHead>
                      <TableHead className="text-center w-16 text-xs">Delete</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {modules.map((module) => {
                      const meta = MODULE_META_MAP.get(module);
                      return (
                        <TableRow key={module} className="hover:bg-slate-50/60">
                          <TableCell className="py-2">
                            <div className="font-medium text-xs text-slate-900">
                              {meta?.label || module.replace(/_/g, " ")}
                            </div>
                            {meta?.description && (
                              <div className="text-[10px] text-slate-500">
                                {meta.description}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-center py-2">
                            <Checkbox
                              checked={permissions[module]?.canRead}
                              onCheckedChange={(c) => handleCheckboxChange(module, "canRead", !!c)}
                            />
                          </TableCell>
                          <TableCell className="text-center py-2">
                            <Checkbox
                              checked={permissions[module]?.canCreate}
                              onCheckedChange={(c) => handleCheckboxChange(module, "canCreate", !!c)}
                            />
                          </TableCell>
                          <TableCell className="text-center py-2">
                            <Checkbox
                              checked={permissions[module]?.canUpdate}
                              onCheckedChange={(c) => handleCheckboxChange(module, "canUpdate", !!c)}
                            />
                          </TableCell>
                          <TableCell className="text-center py-2">
                            <Checkbox
                              checked={permissions[module]?.canDelete}
                              onCheckedChange={(c) => handleCheckboxChange(module, "canDelete", !!c)}
                            />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>
            </div>

            <DialogFooter className="shrink-0 mx-0 mb-0 px-6 py-3.5 border-t border-slate-200 bg-slate-50/80">
              <Button type="button" variant="outline" onClick={() => setIsDialogOpen(false)} className="h-9 text-xs cursor-pointer">
                Cancel
              </Button>
              {(editingRole ? canUpdate : canCreate) && (
                <Button type="submit" disabled={isPending} className="h-9 bg-slate-900 hover:bg-slate-800 text-white text-xs cursor-pointer">
                  {isPending ? "Saving..." : editingRole ? "Save Changes" : "Create Role"}
                </Button>
              )}
            </DialogFooter>
            </fieldset>
          </form>
        </DialogContent>
      </Dialog>

      <DeleteConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Role"
        itemName={deleteTarget?.name}
        itemType="Role"
        description={`Are you sure you want to delete role "${deleteTarget?.name}"? This action cannot be undone.`}
        confirmText="Delete Role"
      />
    </>
  );
}
