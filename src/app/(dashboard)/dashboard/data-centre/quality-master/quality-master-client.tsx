"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Search,
  Plus,
  Edit2,
  Trash2,
  Layers,
  Cpu,
  Building2,
  FlaskConical,
  Loader2,
  X,
  Check,
  ArrowUpRight,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { DataCentreExportActions } from "@/components/data-centre/DataCentreExportActions";
import { buildStructuredQualityCode } from "@/lib/master-data/quality-utils";

interface LinkedRecipe {
  id: string;
  code: string;
  rpMode: string;
  withRpComposition?: Record<string, unknown> | null;
  withoutRpComposition?: Record<string, unknown> | null;
  isActive: boolean;
}

interface LinkedLoomMapping {
  id: string;
  qualityCode: string;
  loomNumbers: number[];
  totalLooms: number;
  reedSpaceCm: number | null;
  mesh: string | null;
}

interface LinkedPartyLink {
  id: string;
  grade: string | null;
  drumSize: string | null;
  party: {
    id: string;
    partyCode: string;
    partyName: string;
    destination: string;
    displayName: string;
  };
}

export interface QualityMasterItem {
  id: string;
  qualityId: string;
  code: string;
  aliases: string[];
  vendor: string | null;
  tapeType: string;
  denier: number | null;
  tapeWidth: number | null;
  strength: number | null;
  eloPercent: number | null;
  colour: string | null;
  colorGroup: string | null;
  bobbinMarking: string | null;
  spacerSize: number | null;
  reedSpaceCm: number | null;
  mesh: string | null;
  requiredAsh: number | null;
  permissibleFabAsh: number | null;
  permissibleTapeAsh: number | null;
  remarks: string | null;
  isActive: boolean;
  recipes: LinkedRecipe[];
  loomMappings: LinkedLoomMapping[];
  partyLinks: LinkedPartyLink[];
}

interface SummaryStats {
  totalQualities: number;
  withDualRecipes: number;
  withAssignedLooms: number;
  totalAssignedLooms: number;
  withPartyLinks: number;
}

const TAPE_TYPES = ["ALL", "PP", "LPP", "HDPE", "SCRAP"] as const;

export function QualityMasterClient() {
  const [items, setItems] = useState<QualityMasterItem[]>([]);
  const [summary, setSummary] = useState<SummaryStats>({
    totalQualities: 0,
    withDualRecipes: 0,
    withAssignedLooms: 0,
    totalAssignedLooms: 0,
    withPartyLinks: 0,
  });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [tapeTypeFilter, setTapeTypeFilter] = useState<string>("ALL");
  const [showInactive, setShowInactive] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<QualityMasterItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [nextAutoQualityId, setNextAutoQualityId] = useState("Q001");
  const [gradeToken, setGradeToken] = useState("S1");

  // Modal fields
  const [code, setCode] = useState("");
  const [aliasesText, setAliasesText] = useState("");
  const [vendor, setVendor] = useState("");
  const [tapeType, setTapeType] = useState("PP");
  const [denier, setDenier] = useState("");
  const [tapeWidth, setTapeWidth] = useState("");
  const [strength, setStrength] = useState("");
  const [eloPercent, setEloPercent] = useState("");
  const [colour, setColour] = useState("");
  const [colorGroup, setColorGroup] = useState("");
  const [bobbinMarking, setBobbinMarking] = useState("");
  const [spacerSize, setSpacerSize] = useState("");
  const [reedSpaceCm, setReedSpaceCm] = useState("");
  const [mesh, setMesh] = useState("");
  const [permissibleFabAsh, setPermissibleFabAsh] = useState("");
  const [permissibleTapeAsh, setPermissibleTapeAsh] = useState("");
  const [loomNumbersText, setLoomNumbersText] = useState("");
  const [remarks, setRemarks] = useState("");
  const [isActive, setIsActive] = useState(true);

  const fetchCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (!showInactive) params.set("activeOnly", "true");
      else params.set("activeOnly", "false");
      if (tapeTypeFilter !== "ALL") params.set("tapeType", tapeTypeFilter);
      if (search.trim()) params.set("search", search.trim());

      const res = await fetch(`/api/data-centre/quality-master?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to load Quality Master");
      setItems(Array.isArray(json.qualities) ? json.qualities : []);
      if (json.summary) setSummary(json.summary);
    } catch (err: any) {
      toast.error(err.message || "Error loading Quality Master");
    } finally {
      setLoading(false);
    }
  }, [showInactive, tapeTypeFilter, search]);

  useEffect(() => {
    const t = setTimeout(() => {
      fetchCatalog();
    }, 150);
    return () => clearTimeout(t);
  }, [fetchCatalog]);

  const openCreateModal = () => {
    setEditing(null);
    setCode("");
    setGradeToken("S1");
    setNextAutoQualityId("Allocating...");
    fetch(`/api/data-centre/quality-master?action=next-code&_t=${Date.now()}`, {
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.nextQualityId) setNextAutoQualityId(j.nextQualityId);
      })
      .catch(() => {});
    setAliasesText("");
    setVendor("");
    setTapeType("PP");
    setDenier("500");
    setTapeWidth("2.45");
    setStrength("");
    setEloPercent("24");
    setColour("White");
    setColorGroup("White");
    setBobbinMarking("");
    setSpacerSize("6.15");
    setReedSpaceCm("");
    setMesh("");
    setPermissibleFabAsh("");
    setPermissibleTapeAsh("");
    setLoomNumbersText("");
    setRemarks("");
    setIsActive(true);
    setModalOpen(true);
  };

  const openEditModal = (q: QualityMasterItem) => {
    setEditing(q);
    setCode(q.code);
    setAliasesText((q.aliases || []).join(", "));
    setVendor(q.vendor || "");
    setTapeType(q.tapeType || "PP");
    setDenier(q.denier !== null && q.denier !== undefined ? String(q.denier) : "");
    setTapeWidth(q.tapeWidth !== null && q.tapeWidth !== undefined ? String(q.tapeWidth) : "");
    setStrength(q.strength !== null && q.strength !== undefined ? String(q.strength) : "");
    setEloPercent(q.eloPercent !== null && q.eloPercent !== undefined ? String(q.eloPercent) : "");
    setColour(q.colour || "");
    setColorGroup(q.colorGroup || "");
    setBobbinMarking(q.bobbinMarking || "");
    setSpacerSize(q.spacerSize !== null && q.spacerSize !== undefined ? String(q.spacerSize) : "");
    setReedSpaceCm(q.reedSpaceCm !== null && q.reedSpaceCm !== undefined ? String(q.reedSpaceCm) : "");
    setMesh(q.mesh || "");
    setPermissibleFabAsh(
      q.permissibleFabAsh !== null && q.permissibleFabAsh !== undefined
        ? String(q.permissibleFabAsh)
        : ""
    );
    setPermissibleTapeAsh(
      q.permissibleTapeAsh !== null && q.permissibleTapeAsh !== undefined
        ? String(q.permissibleTapeAsh)
        : ""
    );
    const allLooms = Array.from(
      new Set(q.loomMappings.flatMap((m) => m.loomNumbers || []))
    ).sort((a, b) => a - b);
    setLoomNumbersText(allLooms.join(", "));
    setRemarks(q.remarks || "");
    setIsActive(q.isActive);
    setModalOpen(true);
  };

  const parseLoomNumbersInput = (raw: string): number[] => {
    return Array.from(
      new Set(
        raw
          .split(/[\s,;]+/)
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n > 0)
      )
    ).sort((a, b) => a - b);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...(editing ? { id: editing.id } : {}),
        code: code.trim(),
        grade: gradeToken.trim() || undefined,
        aliases: aliasesText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        vendor: vendor.trim() || null,
        tapeType,
        denier: denier === "" ? null : Number(denier),
        tapeWidth: tapeWidth === "" ? null : Number(tapeWidth),
        strength: strength === "" ? null : Number(strength),
        eloPercent: eloPercent === "" ? null : Number(eloPercent),
        colour: colour.trim() || null,
        colorGroup: colorGroup.trim() || null,
        bobbinMarking: bobbinMarking.trim() || null,
        spacerSize: spacerSize === "" ? null : Number(spacerSize),
        reedSpaceCm: reedSpaceCm === "" ? null : Number(reedSpaceCm),
        mesh: mesh.trim() || null,
        permissibleFabAsh: permissibleFabAsh === "" ? null : Number(permissibleFabAsh),
        permissibleTapeAsh: permissibleTapeAsh === "" ? null : Number(permissibleTapeAsh),
        loomNumbers: parseLoomNumbersInput(loomNumbersText),
        syncLoomMapping: true,
        remarks: remarks.trim() || null,
        isActive,
      };

      const res = await fetch("/api/data-centre/quality-master", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to save Quality Master");

      toast.success(
        editing
          ? `Updated ${json.quality?.qualityId || editing.qualityId}`
          : `Saved Quality ${json.quality?.qualityId || ""}`
      );
      setModalOpen(false);
      fetchCatalog();
    } catch (err: any) {
      toast.error(err.message || "Error saving Quality Master");
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async (q: QualityMasterItem) => {
    if (!window.confirm(`Deactivate Quality ${q.qualityId} (${q.code})?`)) return;
    try {
      const res = await fetch(`/api/data-centre/quality-master?id=${q.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to deactivate quality");
      toast.success(`Deactivated ${q.qualityId}`);
      fetchCatalog();
    } catch (err: any) {
      toast.error(err.message || "Failed to deactivate quality");
    }
  };

  const activeItems = useMemo(() => items, [items]);

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900">{summary.totalQualities}</div>
            <div className="text-[11px] font-medium text-slate-500">Canonical Qualities</div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
            <FlaskConical className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900">{summary.withDualRecipes}</div>
            <div className="text-[11px] font-medium text-slate-500">With Tape Recipes</div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
            <Cpu className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900">
              {summary.totalAssignedLooms}
              <span className="text-xs font-normal text-slate-400 ml-1">
                ({summary.withAssignedLooms} Qs)
              </span>
            </div>
            <div className="text-[11px] font-medium text-slate-500">Allocated Looms</div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
            <Building2 className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900">{summary.withPartyLinks}</div>
            <div className="text-[11px] font-medium text-slate-500">Linked to Parties</div>
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white p-3.5 rounded-xl border border-slate-200 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search Q001, quality code, alias, colour, or party..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
            />
          </div>

          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg overflow-x-auto">
            {TAPE_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTapeTypeFilter(t)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  tapeTypeFilter === t
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t}
              </button>
            ))}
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
              moduleKey: "QUALITY-MASTER",
              title: "Canonical Quality Master Directory",
              subtitle: "Quality ID, Specification, Dual Recipes, Loom Allocations & Party Links",
              filtersSummary: [
                tapeTypeFilter !== "ALL" ? `Type: ${tapeTypeFilter}` : null,
                search.trim() ? `Search: ${search.trim()}` : null,
              ]
                .filter(Boolean)
                .join(" | "),
              summaryStats: [
                { label: "Total Qualities", value: activeItems.length },
                { label: "With Dual Recipes", value: summary.withDualRecipes },
                { label: "Allocated Looms", value: summary.totalAssignedLooms },
                { label: "Party Linked", value: summary.withPartyLinks },
              ],
              columns: [
                { key: "qualityId", label: "Quality ID", getValue: (r) => r.qualityId },
                { key: "code", label: "Quality Spec Code", getValue: (r) => r.code },
                { key: "tapeType", label: "Type", align: "center", getValue: (r) => r.tapeType },
                { key: "denier", label: "Denier", align: "right", getValue: (r) => r.denier },
                { key: "tapeWidth", label: "Width (mm)", align: "right", getValue: (r) => r.tapeWidth },
                { key: "reedSpaceCm", label: "Reed (cm)", align: "right", getValue: (r) => r.reedSpaceCm },
                { key: "colour", label: "Colour", getValue: (r) => r.colour },
                { key: "bobbinMarking", label: "Bobbin", getValue: (r) => r.bobbinMarking },
                {
                  key: "looms",
                  label: "Looms",
                  getValue: (r) => {
                    const looms = Array.from(
                      new Set(r.loomMappings.flatMap((m) => m.loomNumbers || []))
                    ).sort((a, b) => a - b);
                    return looms.length > 0 ? `${looms.length} (#${looms.join(",")})` : "—";
                  },
                },
                {
                  key: "parties",
                  label: "Linked Parties",
                  getValue: (r) =>
                    r.partyLinks.map((pl) => pl.party.displayName).join(", ") || "—",
                },
              ],
              rows: activeItems,
            })}
          />
          <Link
            href="/dashboard/data-centre/parties"
            className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
          >
            <Building2 className="h-3.5 w-3.5" />
            Party Master
            <ArrowUpRight className="h-3 w-3 text-slate-400" />
          </Link>
          <button
            type="button"
            onClick={openCreateModal}
            className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            New Quality
          </button>
        </div>
      </div>

      {/* Desktop Table */}
      <div className="hidden md:block bg-white rounded-xl border border-slate-200 overflow-hidden">
        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-500 text-sm gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading unified Quality Master...
          </div>
        ) : activeItems.length === 0 ? (
          <div className="p-10 text-center text-slate-500 text-sm">
            No matching qualities found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-3">ID</th>
                  <th className="py-2.5 px-3">Canonical Quality & Aliases</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3">Properties</th>
                  <th className="py-2.5 px-3">Dual Recipes</th>
                  <th className="py-2.5 px-3">Loom Allocations</th>
                  <th className="py-2.5 px-3">Linked Parties (Party - Dest)</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {activeItems.map((q) => {
                  const looms = Array.from(
                    new Set(q.loomMappings.flatMap((m) => m.loomNumbers || []))
                  ).sort((a, b) => a - b);
                  const hasWithRp = q.recipes.some(
                    (r) => r.withRpComposition || r.rpMode === "WITH_RP"
                  );
                  const hasWithoutRp = q.recipes.some(
                    (r) => r.withoutRpComposition || r.rpMode === "WITHOUT_RP"
                  );

                  return (
                    <tr
                      key={q.id}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        !q.isActive ? "opacity-55" : ""
                      }`}
                    >
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                        {q.qualityId}
                      </td>
                      <td className="py-2.5 px-3 max-w-xs">
                        <div className="font-mono font-bold text-slate-900 break-all">
                          {q.code}
                        </div>
                        {q.aliases && q.aliases.length > 0 && (
                          <div className="text-[10px] text-slate-500 mt-0.5 truncate" title={q.aliases.join(", ")}>
                            Aliases: {q.aliases.join(", ")}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold border bg-slate-100 text-slate-800 border-slate-200">
                          {q.tapeType}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                          {q.denier && <span className="font-semibold text-slate-800">{q.denier}D</span>}
                          {q.tapeWidth && <span>{q.tapeWidth}mm</span>}
                          {q.reedSpaceCm && <span>RS:{q.reedSpaceCm}cm</span>}
                          {q.colour && <span>• {q.colour}</span>}
                          {q.bobbinMarking && (
                            <span className="text-slate-500">• Bobbin:{q.bobbinMarking}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {q.recipes.length === 0 ? (
                          <span className="text-[11px] text-slate-400">No recipe</span>
                        ) : (
                          <div className="flex items-center gap-1">
                            {hasWithRp && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white border border-slate-900 text-[10px] font-semibold">
                                WITH RP
                              </span>
                            )}
                            {hasWithoutRp && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-semibold">
                                NO RP
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 max-w-[200px]">
                        {looms.length === 0 ? (
                          <span className="text-[11px] text-slate-400">Unallocated</span>
                        ) : (
                          <div>
                            <span className="font-bold text-slate-800">{looms.length} Looms</span>
                            <div className="text-[10px] text-slate-500 truncate" title={looms.join(", ")}>
                              #{looms.join(", #")}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 max-w-[220px]">
                        {q.partyLinks.length === 0 ? (
                          <span className="text-[11px] text-slate-400">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {q.partyLinks.map((pl) => (
                              <span
                                key={pl.id}
                                className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-medium"
                              >
                                {pl.party.displayName}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(q)}
                            className="p-1.5 rounded hover:bg-slate-100 text-slate-600 hover:text-slate-900 cursor-pointer"
                            title="Edit Quality & Loom Allocation"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
                          {q.isActive && (
                            <button
                              type="button"
                              onClick={() => handleDeactivate(q)}
                              className="p-1.5 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                              title="Deactivate Quality"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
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
            Loading Quality Master...
          </div>
        ) : (
          activeItems.map((q) => {
            const looms = Array.from(
              new Set(q.loomMappings.flatMap((m) => m.loomNumbers || []))
            ).sort((a, b) => a - b);
            return (
              <div key={q.id} className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white font-mono text-[10px] font-bold">
                        {q.qualityId}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                        {q.tapeType}
                      </span>
                    </div>
                    <div className="font-mono font-bold text-xs text-slate-900 mt-1 break-all">
                      {q.code}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditModal(q)}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-600"
                  >
                    <Edit2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
                  {q.denier && <span>Denier: {q.denier}</span>}
                  {q.tapeWidth && <span>Width: {q.tapeWidth}mm</span>}
                  {q.reedSpaceCm && <span>Reed: {q.reedSpaceCm}cm</span>}
                  {q.colour && <span>Colour: {q.colour}</span>}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 text-[11px]">
                  <span className="font-semibold text-slate-700">
                    Looms: {looms.length > 0 ? `${looms.length} (#${looms.slice(0, 6).join(",")}${looms.length > 6 ? "..." : ""})` : "None"}
                  </span>
                  <span className="text-slate-500">
                    {q.partyLinks.map((pl) => pl.party.displayName).join(", ") || "No party linked"}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 sticky top-0 bg-white z-10">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editing ? `Edit ${editing.qualityId} — ${editing.code}` : "Create Canonical Quality"}
                </h3>
                <p className="text-xs text-slate-500">
                  Changes sync automatically to Tape Plant Recipes & Loom Machine Mappings.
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
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Auto Quality Code
                  </label>
                  <div className="px-3 py-2 border border-slate-200 rounded-lg bg-slate-100 font-mono font-bold text-slate-900 select-all">
                    {editing ? editing.qualityId : nextAutoQualityId}
                  </div>
                </div>
                <div className="md:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-semibold text-slate-700">
                      Specification Code
                    </label>
                    {!editing && (
                      <button
                        type="button"
                        onClick={() => {
                          const built = buildStructuredQualityCode({
                            vendor,
                            tapeType,
                            colour,
                            denier,
                            reedSpaceCm,
                            grade: gradeToken,
                          });
                          if (built) setCode(built);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
                      >
                        <Sparkles className="h-3 w-3" />
                        Auto-fill from specs
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="Leave blank to auto-generate or type UTCL/PP/Y/490/76/S1"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tape Type</label>
                  <select
                    value={tapeType}
                    onChange={(e) => setTapeType(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-semibold"
                  >
                    <option value="PP">PP</option>
                    <option value="LPP">LPP</option>
                    <option value="HDPE">HDPE</option>
                    <option value="SCRAP">SCRAP</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Known Spelling Aliases (comma separated)
                </label>
                <input
                  type="text"
                  value={aliasesText}
                  onChange={(e) => setAliasesText(e.target.value)}
                  placeholder="e.g. ULTR/PP/YLO/490/76/S1, UTCL/PP YL/490/76/S1"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Denier</label>
                  <input
                    type="number"
                    step="any"
                    value={denier}
                    onChange={(e) => setDenier(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tape Width (mm)</label>
                  <input
                    type="number"
                    step="any"
                    value={tapeWidth}
                    onChange={(e) => setTapeWidth(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Reed Space (cm)</label>
                  <input
                    type="number"
                    step="any"
                    value={reedSpaceCm}
                    onChange={(e) => setReedSpaceCm(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Spacer</label>
                  <input
                    type="number"
                    step="any"
                    value={spacerSize}
                    onChange={(e) => setSpacerSize(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Colour</label>
                  <input
                    type="text"
                    value={colour}
                    onChange={(e) => setColour(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Color Group</label>
                  <input
                    type="text"
                    value={colorGroup}
                    onChange={(e) => setColorGroup(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Bobbin Marking</label>
                  <input
                    type="text"
                    value={bobbinMarking}
                    onChange={(e) => setBobbinMarking(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mesh</label>
                  <input
                    type="text"
                    value={mesh}
                    onChange={(e) => setMesh(e.target.value)}
                    placeholder="e.g. 10x10"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Strength (GPD)</label>
                  <input
                    type="number"
                    step="any"
                    value={strength}
                    onChange={(e) => setStrength(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Elo %</label>
                  <input
                    type="number"
                    step="any"
                    value={eloPercent}
                    onChange={(e) => setEloPercent(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Fab Ash %</label>
                  <input
                    type="number"
                    step="any"
                    value={permissibleFabAsh}
                    onChange={(e) => setPermissibleFabAsh(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tape Ash %</label>
                  <input
                    type="number"
                    step="any"
                    value={permissibleTapeAsh}
                    onChange={(e) => setPermissibleTapeAsh(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Allocated Loom Numbers (comma separated)
                  </label>
                  <input
                    type="text"
                    value={loomNumbersText}
                    onChange={(e) => setLoomNumbersText(e.target.value)}
                    placeholder="e.g. 1, 2, 3, 19, 20, 21"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Vendor Prefix</label>
                  <input
                    type="text"
                    value={vendor}
                    onChange={(e) => setVendor(e.target.value)}
                    placeholder="e.g. UTCL, AMB"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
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
                  Active Quality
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
                    {editing ? "Save Changes" : "Create Quality"}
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
