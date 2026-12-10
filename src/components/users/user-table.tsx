"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { ShieldCheck, Mail, Briefcase, Building, UserCog, Trash2 } from "lucide-react";

type UserTableProps = {
  users: any[];
  isPending: boolean;
  onToggleStatus: (id: string, currentStatus: boolean) => Promise<void>;
  onEdit: (user: any) => void;
  onDelete?: (user: any) => void;
  currentUserId?: string | null;
  canUpdate?: boolean;
  canDelete?: boolean;
};

export function UserTable({
  users,
  isPending,
  onToggleStatus,
  onEdit,
  onDelete,
  currentUserId,
  canUpdate = true,
  canDelete = true,
}: UserTableProps) {
  const showActionsColumn = canUpdate || (canDelete && Boolean(onDelete));
  const getInitials = (name: string) => {
    return name ? name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase() : 'US';
  };

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader className="bg-slate-50/80">
          <TableRow className="hover:bg-transparent border-slate-200">
            <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 pl-5 py-2.5">
              User
            </TableHead>
            <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 py-2.5">
              Role
            </TableHead>
            <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 py-2.5">
              Department
            </TableHead>
            <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 py-2.5">
              Status
            </TableHead>
            {showActionsColumn && (
              <TableHead className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 text-right pr-5 py-2.5">
                Actions
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody className="divide-y divide-slate-100">
          {users.length === 0 && (
            <TableRow>
              <TableCell colSpan={showActionsColumn ? 5 : 4} className="text-center text-slate-500 py-14">
                <div className="flex flex-col items-center justify-center gap-2">
                  <div className="p-3 rounded-lg bg-slate-100 border border-slate-200">
                    <ShieldCheck className="w-6 h-6 text-slate-400" />
                  </div>
                  <p className="text-xs font-medium text-slate-600">
                    No users match the current filter.
                  </p>
                </div>
              </TableCell>
            </TableRow>
          )}
          {users.map((user) => {
            const isSelf = Boolean(currentUserId && user.id === currentUserId);
            return (
            <TableRow
              key={user.id}
              className="border-slate-100 hover:bg-slate-50/70 transition-colors group"
            >
              <TableCell className="py-3 pl-5">
                <div className="flex items-center gap-3">
                  <Avatar className="h-9 w-9 border border-slate-200 bg-slate-100">
                    <AvatarFallback className="bg-slate-100 text-slate-700 font-semibold text-xs">
                      {getInitials(user.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {user.name || "Unnamed User"}
                      </span>
                      {isSelf && (
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded border border-sky-200 bg-sky-50 text-sky-700">
                          You
                        </span>
                      )}
                    </div>
                    <div className="flex items-center text-[11px] text-slate-500 gap-1.5 mt-0.5 flex-wrap">
                      <Mail className="w-3 h-3 shrink-0" />
                      <span className="truncate">{user.email}</span>
                      {user.employeeId && (
                        <>
                          <span className="text-slate-300">•</span>
                          <span className="font-mono bg-slate-100 border border-slate-200/70 px-1.5 py-0.5 rounded text-slate-700 text-[10px]">
                            ID: {user.employeeId}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </TableCell>
              <TableCell className="py-3">
                {user.role ? (
                  <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700">
                    <Briefcase className="w-3 h-3 text-slate-400" />
                    <span>{user.role.name}</span>
                  </div>
                ) : (
                  <span className="text-slate-400 text-xs">Unassigned</span>
                )}
              </TableCell>
              <TableCell className="py-3">
                {user.department ? (
                  <div className="flex items-center gap-1.5 text-xs text-slate-700">
                    <Building className="w-3.5 h-3.5 text-slate-400" />
                    <span>{user.department.name}</span>
                  </div>
                ) : (
                  <span className="text-slate-400 text-xs">—</span>
                )}
              </TableCell>
              <TableCell className="py-3">
                <div className="flex items-center gap-2.5">
                  <Switch
                    checked={user.isActive}
                    onCheckedChange={() => onToggleStatus(user.id, user.isActive)}
                    disabled={isPending || !canUpdate}
                    className="data-[state=checked]:bg-slate-900 scale-90"
                  />
                  <Badge
                    variant="outline"
                    className={`rounded-md text-[11px] font-medium ${
                      user.isActive
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                        : "bg-slate-100 text-slate-600 border-slate-200"
                    }`}
                  >
                    {user.isActive ? "Active" : "Inactive"}
                  </Badge>
                </div>
              </TableCell>
              {showActionsColumn && (
                <TableCell className="text-right pr-5 py-3">
                  <div className="inline-flex items-center justify-end gap-1">
                    {canUpdate && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2.5 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                        onClick={() => onEdit(user)}
                        disabled={isPending}
                      >
                        <UserCog className="w-3.5 h-3.5 mr-1" />
                        Edit
                      </Button>
                    )}
                    {canDelete && onDelete && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-slate-400 hover:bg-rose-50 hover:text-rose-600 rounded-md disabled:opacity-30 cursor-pointer"
                        onClick={() => onDelete(user)}
                        disabled={isPending || isSelf}
                        title={isSelf ? "You cannot delete your own account" : `Delete ${user.name || user.email || "user"}`}
                        aria-label={`Delete ${user.name || user.email || "user"}`}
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
  );
}
