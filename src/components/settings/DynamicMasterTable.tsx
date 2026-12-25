"use client";

import { useState, useEffect, useCallback } from "react";
import { Plus, Search, Edit2, Trash2, Loader2, X } from "lucide-react";
import { ModelConfig } from "@/lib/config/master-data";
import { DynamicFormModal } from "./DynamicFormModal";
import { DeleteConfirmDialog } from "@/components/ui/delete-confirm-dialog";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { useModulePermissions } from "@/components/providers/PermissionsProvider";
import { DataCentreExportActions } from "@/components/data-centre/DataCentreExportActions";

interface Props {
  modelConfig: ModelConfig;
}

export function DynamicMasterTable({ modelConfig }: Props) {
  const { canCreate, canUpdate, canDelete } = useModulePermissions(
    modelConfig.requiredModule || "SETTINGS"
  );
  const showActionsColumn = canUpdate || canDelete;
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<any | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/settings/master-data/${modelConfig.modelName}`);
      if (!res.ok) throw new Error("Failed to fetch data");
      const json = await res.json();
      setData(json);
    } catch {
      toast.error("Failed to load records");
    } finally {
      setLoading(false);
    }
  }, [modelConfig.modelName]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleDelete = async () => {
    if (!deleteTarget?.id) return;
    setIsDeleting(true);
    try {
      const res = await fetch(
        `/api/settings/master-data/${modelConfig.modelName}/${deleteTarget.id}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.error || "Failed to delete record");
      }
      toast.success("Record deleted successfully");
      setDeleteTarget(null);
      fetchData();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleOpenEdit = (record: any) => {
    setEditingRecord(record);
    setIsFormOpen(true);
  };

  const handleOpenAdd = () => {
    setEditingRecord(null);
    setIsFormOpen(true);
  };

  const visibleFields = modelConfig.fields.filter((f) => !f.hiddenInTable);
  const filteredData = data.filter((record) => {
    if (!search.trim()) return true;
    const searchLower = search.trim().toLowerCase();
    return visibleFields.some((field) => {
      const val = record[field.key];
      return val !== null && val !== undefined && String(val).toLowerCase().includes(searchLower);
    });
  });

  const singularTitle = modelConfig.title.replace(/ies$/, "y").replace(/s$/, "");

  return (
    <>
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        {/* Card Header + Toolbar */}
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight text-slate-900">
                {modelConfig.title}
              </h2>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200/80 text-[11px] font-mono font-medium text-slate-600 tabular-nums">
                {filteredData.length}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {modelConfig.description}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-60">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
              <input
                type="text"
                placeholder={`Filter ${modelConfig.title.toLowerCase()}...`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full h-9 pl-8 pr-8 bg-slate-50/70 border border-slate-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-900 transition-colors"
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

            <DataCentreExportActions
              disabled={loading}
              getConfig={() => ({
                moduleKey: modelConfig.modelName,
                title: `${modelConfig.title} Master`,
                subtitle: modelConfig.description,
                filtersSummary: search.trim() ? `Search: ${search.trim()}` : undefined,
                summaryStats: [
                  { label: "Total Records", value: data.length },
                  { label: "Showing", value: filteredData.length },
                ],
                columns: visibleFields.map((field) => ({
                  key: field.key,
                  label: field.label,
                  align: field.type === "number" ? "right" : "left",
                  getValue: (row: any) => {
                    const v = row[field.key];
                    if (field.key === "isActive" || typeof v === "boolean") {
                      return v ? "Active" : "Inactive";
                    }
                    return v;
                  },
                })),
                rows: filteredData,
              })}
            />

            {canCreate && (
              <Button
                size="sm"
                onClick={handleOpenAdd}
                className="h-9 px-3.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg shrink-0 gap-1.5 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add {singularTitle}</span>
              </Button>
            )}
          </div>
        </div>

        {/* Data Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50/80 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                {visibleFields.map((field) => (
                  <th key={field.key} className="px-4 py-2.5 whitespace-nowrap">
                    {field.label}
                  </th>
                ))}
                {showActionsColumn && (
                  <th className="px-4 py-2.5 text-right w-24">Actions</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={visibleFields.length + (showActionsColumn ? 1 : 0)} className="px-4 py-12 text-center">
                    <Loader2 className="h-5 w-5 animate-spin text-slate-400 mx-auto mb-2" />
                    <p className="text-xs text-slate-500">Loading records...</p>
                  </td>
                </tr>
              ) : filteredData.length === 0 ? (
                <tr>
                  <td colSpan={visibleFields.length + (showActionsColumn ? 1 : 0)} className="px-4 py-12 text-center">
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      No records found
                    </p>
                    <p className="text-xs text-slate-400">
                      {search
                        ? "No entries match your search filter."
                        : `Click "Add ${singularTitle}" to create the first entry.`}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredData.map((record, idx) => (
                  <tr
                    key={record.id || idx}
                    className="hover:bg-slate-50/70 transition-colors"
                  >
                    {visibleFields.map((field) => {
                      const raw = record[field.key];
                      const isCode =
                        field.key === "code" ||
                        field.key === "abbreviation" ||
                        field.key === "key";

                      return (
                        <td key={field.key} className="px-4 py-3 text-xs text-slate-700">
                          {field.type === "boolean" ? (
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                                raw
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
                                  : "bg-slate-100 text-slate-600 border-slate-200"
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  raw ? "bg-emerald-600" : "bg-slate-400"
                                }`}
                              />
                              {raw ? "Active" : "Inactive"}
                            </span>
                          ) : field.type === "select" ? (
                            <span
                              className="inline-block truncate max-w-[180px] text-slate-800 font-medium"
                              title={String(raw ?? "")}
                            >
                              {field.key === "uomId" && record.uom
                                ? record.uom.abbreviation || record.uom.name
                                : field.key.endsWith("Id") && record[field.key.slice(0, -2)]?.name
                                ? record[field.key.slice(0, -2)].name
                                : field.options?.find((o) => o.value === raw)?.label ||
                                  raw ||
                                  "—"}
                            </span>
                          ) : isCode && raw ? (
                            <span className="font-mono text-[11px] font-medium bg-slate-100 border border-slate-200/70 text-slate-800 px-1.5 py-0.5 rounded">
                              {raw}
                            </span>
                          ) : (
                            <span className={field.key === "name" ? "font-medium text-slate-900" : ""}>
                              {raw || "—"}
                            </span>
                          )}
                        </td>
                      );
                    })}
                    {showActionsColumn && (
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {canUpdate && (
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(record)}
                              className="p-1.5 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                              title="Edit record"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(record)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                              title="Delete record"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {isFormOpen && (
        <DynamicFormModal
          modelConfig={modelConfig}
          initialData={editingRecord}
          onClose={() => setIsFormOpen(false)}
          onSuccess={() => {
            setIsFormOpen(false);
            fetchData();
          }}
        />
      )}

      <DeleteConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        onConfirm={handleDelete}
        title={`Delete ${singularTitle}`}
        itemName={deleteTarget?.name || deleteTarget?.code || deleteTarget?.key || "record"}
        itemType={singularTitle.toLowerCase()}
        description="Are you sure you want to delete this record? This action cannot be undone and may fail if referenced by active plant entries."
        confirmText="Delete Record"
        isLoading={isDeleting}
      />
    </>
  );
}
