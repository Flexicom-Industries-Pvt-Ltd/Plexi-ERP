"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Building2,
  MapPin,
  Layers,
  Plus,
  Search,
  Edit2,
  Trash2,
  Loader2,
  X,
  Check,
  ArrowUpRight,
} from "lucide-react";
import { toast } from "sonner";
import { DataCentreExportActions } from "@/components/data-centre/DataCentreExportActions";

interface QualityOption {
  id: string;
  qualityId: string;
  code: string;
  tapeType: string;
  colour: string | null;
  denier: number | null;
}

interface PartyQualityLinkItem {
  id: string;
  qualityMasterId: string;
  grade: string | null;
  drumSize: string | null;
  targetProductionMtrs: number | null;
  remarks: string | null;
  qualityMaster: QualityOption;
}

interface PartyMasterItem {
  id: string;
  partyCode: string;
  partyName: string;
  destination: string;
  displayName: string;
  remarks: string | null;
  isActive: boolean;
  qualityLinks: PartyQualityLinkItem[];
}

interface EditableQualityRow {
  qualityCode: string;
  grade: string;
  drumSize: string;
  targetProductionMtrs: string;
  remarks: string;
}

export function PartiesClient() {
  const [parties, setParties] = useState<PartyMasterItem[]>([]);
  const [summary, setSummary] = useState({
    totalPartyDestinations: 0,
    uniqueCompanies: 0,
    uniqueDestinations: 0,
    totalQualityMappings: 0,
    multiQualityParties: 0,
  });
  const [qualityCatalog, setQualityCatalog] = useState<QualityOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PartyMasterItem | null>(null);
  const [saving, setSaving] = useState(false);

  const [partyName, setPartyName] = useState("");
  const [destination, setDestination] = useState("");
  const [remarks, setRemarks] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [qualityRows, setQualityRows] = useState<EditableQualityRow[]>([
    { qualityCode: "", grade: "", drumSize: "", targetProductionMtrs: "", remarks: "" },
  ]);

  const fetchParties = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("activeOnly", showInactive ? "false" : "true");
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`/api/data-centre/parties?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to load parties");
      setParties(Array.isArray(json.parties) ? json.parties : []);
      if (json.summary) setSummary(json.summary);
    } catch (err: any) {
      toast.error(err.message || "Error loading Party Master");
    } finally {
      setLoading(false);
    }
  }, [showInactive, search]);

  useEffect(() => {
    const t = setTimeout(() => {
      fetchParties();
    }, 150);
    return () => clearTimeout(t);
  }, [fetchParties]);

  useEffect(() => {
    fetch("/api/data-centre/quality-master?activeOnly=true")
      .then((r) => r.json())
      .then((json) => {
        if (Array.isArray(json?.qualities)) {
          setQualityCatalog(json.qualities);
        }
      })
      .catch(() => {});
  }, []);

  const openCreateModal = () => {
    setEditing(null);
    setPartyName("");
    setDestination("");
    setRemarks("");
    setIsActive(true);
    setQualityRows([
      { qualityCode: "", grade: "", drumSize: "", targetProductionMtrs: "", remarks: "" },
    ]);
    setModalOpen(true);
  };

  const openEditModal = (p: PartyMasterItem) => {
    setEditing(p);
    setPartyName(p.partyName);
    setDestination(p.destination);
    setRemarks(p.remarks || "");
    setIsActive(p.isActive);
    setQualityRows(
      p.qualityLinks.length > 0
        ? p.qualityLinks.map((ql) => ({
            qualityCode: ql.qualityMaster.code,
            grade: ql.grade || "",
            drumSize: ql.drumSize || "",
            targetProductionMtrs:
              ql.targetProductionMtrs !== null && ql.targetProductionMtrs !== undefined
                ? String(ql.targetProductionMtrs)
                : "",
            remarks: ql.remarks || "",
          }))
        : [{ qualityCode: "", grade: "", drumSize: "", targetProductionMtrs: "", remarks: "" }]
    );
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partyName.trim()) {
      toast.error("Party Name is required");
      return;
    }

    setSaving(true);
    try {
      const cleanLinks = qualityRows
        .filter((r) => r.qualityCode.trim().length > 0)
        .map((r) => ({
          qualityCode: r.qualityCode.trim(),
          grade: r.grade.trim() || null,
          drumSize: r.drumSize.trim() || null,
          targetProductionMtrs: r.targetProductionMtrs ? Number(r.targetProductionMtrs) : null,
          remarks: r.remarks.trim() || null,
        }));

      const res = await fetch("/api/data-centre/parties", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(editing ? { id: editing.id } : {}),
          partyName: partyName.trim(),
          destination: destination.trim() || "Primary Unit",
          remarks: remarks.trim() || null,
          isActive,
          qualityLinks: cleanLinks,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to save Party Master");

      toast.success(`Saved ${json.party?.displayName || partyName}`);
      setModalOpen(false);
      fetchParties();
    } catch (err: any) {
      toast.error(err.message || "Error saving Party Master");
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async (p: PartyMasterItem) => {
    if (!window.confirm(`Deactivate party "${p.displayName}"?`)) return;
    try {
      const res = await fetch(`/api/data-centre/parties?id=${p.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to deactivate party");
      toast.success(`Deactivated ${p.displayName}`);
      fetchParties();
    } catch (err: any) {
      toast.error(err.message || "Error deactivating party");
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
            <Building2 className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900">{summary.totalPartyDestinations}</div>
            <div className="text-[11px] font-medium text-slate-500">Party-Destinations</div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
            <MapPin className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900">
              {summary.uniqueCompanies}
              <span className="text-xs font-normal text-slate-400 ml-1">
                / {summary.uniqueDestinations} dest
              </span>
            </div>
            <div className="text-[11px] font-medium text-slate-500">Companies / Locations</div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900">{summary.totalQualityMappings}</div>
            <div className="text-[11px] font-medium text-slate-500">Party-Quality Links</div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900">{summary.multiQualityParties}</div>
            <div className="text-[11px] font-medium text-slate-500">Multi-Quality Parties</div>
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white p-3.5 rounded-xl border border-slate-200 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search PTY-001, Ultratech, Roorkee, Q001, grade..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
            />
          </div>
          <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
              className="rounded border-slate-300 text-primary focus:ring-primary"
            />
            Show Inactive
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <DataCentreExportActions
            disabled={loading}
            getConfig={() => ({
              moduleKey: "PARTY-MASTER",
              title: "Party & Destination Master Directory",
              subtitle: "Unique Party-Destination Entities & Linked Quality Specifications",
              filtersSummary: search.trim() ? `Search: ${search.trim()}` : undefined,
              summaryStats: [
                { label: "Party-Destinations", value: parties.length },
                { label: "Companies", value: summary.uniqueCompanies },
                { label: "Quality Links", value: summary.totalQualityMappings },
                { label: "Multi-Quality", value: summary.multiQualityParties },
              ],
              columns: [
                { key: "partyCode", label: "Code", getValue: (p) => p.partyCode },
                { key: "partyName", label: "Party Name", getValue: (p) => p.partyName },
                { key: "destination", label: "Destination", getValue: (p) => p.destination },
                { key: "displayName", label: "Entity Name", getValue: (p) => p.displayName },
                {
                  key: "qualities",
                  label: "Assigned Qualities",
                  getValue: (p) =>
                    p.qualityLinks
                      .map(
                        (ql) =>
                          `${ql.qualityMaster.qualityId} ${ql.qualityMaster.code}${
                            ql.grade ? ` (${ql.grade})` : ""
                          }`
                      )
                      .join("; ") || "—",
                },
                {
                  key: "status",
                  label: "Status",
                  align: "center",
                  getValue: (p) => (p.isActive ? "Active" : "Inactive"),
                },
              ],
              rows: parties,
            })}
          />
          <Link
            href="/dashboard/data-centre/quality-master"
            className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
          >
            <Layers className="h-3.5 w-3.5" />
            Quality Master
            <ArrowUpRight className="h-3 w-3 text-slate-400" />
          </Link>
          <button
            type="button"
            onClick={openCreateModal}
            className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Party-Destination
          </button>
        </div>
      </div>

      {/* Desktop Table */}
      <div className="hidden md:block bg-white rounded-xl border border-slate-200 overflow-hidden">
        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-500 text-sm gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading Party Master...
          </div>
        ) : parties.length === 0 ? (
          <div className="p-10 text-center text-slate-500 text-sm">
            No parties match your filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-3">Code</th>
                  <th className="py-2.5 px-3">Party Name</th>
                  <th className="py-2.5 px-3">Destination</th>
                  <th className="py-2.5 px-3">Display Entity</th>
                  <th className="py-2.5 px-3">Assigned Qualities & Specs (1..N)</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {parties.map((p) => (
                  <tr
                    key={p.id}
                    className={`hover:bg-slate-50/80 transition-colors ${
                      !p.isActive ? "opacity-55" : ""
                    }`}
                  >
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-700 whitespace-nowrap">
                      {p.partyCode}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                      {p.partyName}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                        <MapPin className="h-3 w-3 text-slate-400" />
                        {p.destination}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-700 whitespace-nowrap">
                      {p.displayName}
                    </td>
                    <td className="py-2.5 px-3">
                      {p.qualityLinks.length === 0 ? (
                        <span className="text-[11px] text-slate-400">No quality mapped</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {p.qualityLinks.map((ql) => (
                            <span
                              key={ql.id}
                              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-[11px]"
                            >
                              <span className="font-mono font-bold text-slate-900">
                                {ql.qualityMaster.qualityId}
                              </span>
                              <span className="font-mono text-slate-700">
                                {ql.qualityMaster.code}
                              </span>
                              {(ql.grade || ql.drumSize) && (
                                <span className="text-slate-500">
                                  ({[ql.grade, ql.drumSize].filter(Boolean).join(" • ")})
                                </span>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(p)}
                          className="p-1.5 rounded hover:bg-slate-100 text-slate-600 hover:text-slate-900 cursor-pointer"
                          title="Edit Party & Assigned Qualities"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        {p.isActive && (
                          <button
                            type="button"
                            onClick={() => handleDeactivate(p)}
                            className="p-1.5 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="Deactivate Party"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Mobile Cards */}
      <div className="md:hidden space-y-2.5">
        {loading ? (
          <div className="bg-white rounded-xl border border-slate-200 p-6 flex items-center justify-center text-slate-500 text-xs gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading Party Master...
          </div>
        ) : (
          parties.map((p) => (
            <div key={p.id} className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono text-[10px] font-bold text-slate-500">
                    {p.partyCode}
                  </span>
                  <div className="text-sm font-bold text-slate-900">{p.displayName}</div>
                </div>
                <button
                  type="button"
                  onClick={() => openEditModal(p)}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600"
                >
                  <Edit2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                {p.qualityLinks.map((ql) => (
                  <span
                    key={ql.id}
                    className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-mono text-slate-800"
                  >
                    {ql.qualityMaster.qualityId} • {ql.qualityMaster.code}
                  </span>
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 sticky top-0 bg-white z-10">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editing ? `Edit ${editing.displayName}` : "Add Party-Destination"}
                </h3>
                <p className="text-xs text-slate-500">
                  Each unique (Party Name + Destination) acts as its own Party and can hold multiple Qualities.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Party Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={partyName}
                    onChange={(e) => setPartyName(e.target.value)}
                    placeholder="e.g. Ultratech"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Destination / Unit *
                  </label>
                  <input
                    type="text"
                    required
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    placeholder="e.g. Roorkee, Jalandhar, Nalagarh"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-slate-800">
                    Assigned Qualities ({qualityRows.length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setQualityRows((prev) => [
                        ...prev,
                        {
                          qualityCode: "",
                          grade: "",
                          drumSize: "",
                          targetProductionMtrs: "",
                          remarks: "",
                        },
                      ])
                    }
                    className="px-2.5 py-1 rounded border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    Add Quality
                  </button>
                </div>

                <div className="space-y-2">
                  {qualityRows.map((row, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-500">
                          Quality #{idx + 1}
                        </span>
                        {qualityRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setQualityRows((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-rose-600 hover:text-rose-700 text-[11px] font-semibold cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <div>
                          <select
                            value={row.qualityCode}
                            onChange={(e) => {
                              const v = e.target.value;
                              setQualityRows((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, qualityCode: v } : item
                                )
                              );
                            }}
                            className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                          >
                            <option value="">-- Select Quality Master --</option>
                            {qualityCatalog.map((qc) => (
                              <option key={qc.id} value={qc.code}>
                                {qc.qualityId} — {qc.code}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          <input
                            type="text"
                            placeholder="Grade"
                            value={row.grade}
                            onChange={(e) => {
                              const v = e.target.value;
                              setQualityRows((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, grade: v } : item))
                              );
                            }}
                            className="px-2 py-2 border border-slate-300 rounded-lg bg-white"
                          />
                          <input
                            type="text"
                            placeholder="Drum Size"
                            value={row.drumSize}
                            onChange={(e) => {
                              const v = e.target.value;
                              setQualityRows((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, drumSize: v } : item
                                )
                              );
                            }}
                            className="px-2 py-2 border border-slate-300 rounded-lg bg-white"
                          />
                          <input
                            type="number"
                            placeholder="Target Mtrs"
                            value={row.targetProductionMtrs}
                            onChange={(e) => {
                              const v = e.target.value;
                              setQualityRows((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? { ...item, targetProductionMtrs: v }
                                    : item
                                )
                              );
                            }}
                            className="px-2 py-2 border border-slate-300 rounded-lg bg-white"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Remarks</label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Active Party
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                    {editing ? "Save Changes" : "Save Party"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
