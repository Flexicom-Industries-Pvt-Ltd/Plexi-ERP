"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Package, Plus, Search, X } from "lucide-react";
import { AvailableConversionRoll } from "@/lib/production/conversion-available-rolls";
import { formatPrintingMachineLabel } from "@/lib/printing/printing-types";

export interface ConversionRollSelectorProps {
  value: string;
  availableRolls: AvailableConversionRoll[];
  alreadySelectedRollNumbers?: string[];
  onChange: (rollNumber: string, selectedRoll?: AvailableConversionRoll) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}

type StockStateFilter = "ALL" | "LAM" | "UNLAM";

export function ConversionRollSelector({
  value,
  availableRolls,
  alreadySelectedRollNumbers = [],
  onChange,
  placeholder = "— Select Printed Roll —",
  className = "",
  disabled = false,
}: ConversionRollSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [stockFilter, setStockFilter] = useState<StockStateFilter>("ALL");
  const [mounted, setMounted] = useState(false);
  const [dropdownCoords, setDropdownCoords] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    placement: "bottom" | "top";
  }>({ top: 0, left: 0, width: 390, maxHeight: 350, placement: "bottom" });

  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const updateDropdownPosition = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const preferredHeight = 350;

    const placement: "bottom" | "top" =
      spaceBelow < preferredHeight && spaceAbove > spaceBelow ? "top" : "bottom";

    const maxAvailableHeight =
      placement === "top"
        ? Math.max(160, Math.min(350, spaceAbove - 16))
        : Math.max(160, Math.min(350, spaceBelow - 16));

    const width = Math.min(Math.max(rect.width, 390), 500);

    let left = rect.left;
    if (left + width > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - width - 12);
    }
    if (left < 12) left = 12;

    const top = placement === "bottom" ? rect.bottom + 4 : rect.top - 4;
    setDropdownCoords({
      top,
      left,
      width,
      maxHeight: maxAvailableHeight,
      placement,
    });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    updateDropdownPosition();
    const handleReposition = () => updateDropdownPosition();
    window.addEventListener("scroll", handleReposition, { capture: true, passive: true });
    window.addEventListener("resize", handleReposition, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleReposition, { capture: true });
      window.removeEventListener("resize", handleReposition);
    };
  }, [isOpen, updateDropdownPosition]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 40);
    } else {
      setSearchQuery("");
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        listRef.current &&
        !listRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen]);

  const currentRoll = useMemo(() => {
    if (!value) return null;
    return availableRolls.find(
      (r) => r.rollNumber.toLowerCase() === value.trim().toLowerCase()
    );
  }, [value, availableRolls]);

  const counts = useMemo(() => {
    const lam = availableRolls.filter((r) => r.laminationState === "LAM").length;
    const unlam = availableRolls.filter((r) => r.laminationState === "UNLAM").length;
    return { all: availableRolls.length, lam, unlam };
  }, [availableRolls]);

  const filteredRolls = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return availableRolls.filter((r) => {
      if (stockFilter !== "ALL" && r.laminationState !== stockFilter) return false;
      if (!q) return true;
      const parties = (r.linkedParties || []).map((p) => p.displayName).join(" ").toLowerCase();
      return (
        r.rollNumber.toLowerCase().includes(q) ||
        r.quality.toLowerCase().includes(q) ||
        (r.qualityId || "").toLowerCase().includes(q) ||
        r.companyName.toLowerCase().includes(q) ||
        r.unitName.toLowerCase().includes(q) ||
        String(r.loomNumber).toLowerCase().includes(q) ||
        parties.includes(q)
      );
    });
  }, [availableRolls, stockFilter, searchQuery]);

  const handleSelect = (roll: AvailableConversionRoll) => {
    onChange(roll.rollNumber, roll);
    setIsOpen(false);
  };

  const handleCustomSubmit = () => {
    const q = searchQuery.trim();
    if (!q) return;
    onChange(q);
    setIsOpen(false);
  };

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        className={`w-full h-8 px-2 rounded-md border text-xs flex items-center justify-between gap-1.5 transition-colors cursor-pointer text-left ${
          value
            ? "bg-slate-50 border-slate-300 hover:bg-slate-100 text-slate-900 font-semibold"
            : "bg-white border-slate-300 hover:bg-slate-50 text-slate-500"
        } ${disabled ? "opacity-50 cursor-not-allowed" : ""}`}
      >
        <div className="flex items-center gap-1.5 min-w-0 truncate">
          <Package className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          {value ? (
            <>
              <span className="font-mono font-bold text-slate-900 truncate">
                {value}
              </span>
              {currentRoll && (
                <span
                  className={`shrink-0 px-1 py-0.5 rounded text-[9px] font-bold border ${
                    currentRoll.laminationState === "LAM"
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-slate-100 text-slate-700 border-slate-300"
                  }`}
                >
                  {currentRoll.laminationState}
                </span>
              )}
            </>
          ) : (
            <span className="text-slate-400 italic truncate">{placeholder}</span>
          )}
        </div>
        <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
      </button>

      {mounted &&
        isOpen &&
        createPortal(
          <div
            ref={listRef}
            style={{
              position: "fixed",
              top: `${dropdownCoords.top}px`,
              left: `${dropdownCoords.left}px`,
              width: `${dropdownCoords.width}px`,
              transform: dropdownCoords.placement === "top" ? "translateY(-100%)" : "none",
              zIndex: 9999,
            }}
            className="bg-white rounded-xl shadow-2xl border border-slate-300 flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-100"
          >
            {/* LAM / UNLAM Filter Tabs */}
            <div className="px-2 pt-2 pb-1.5 border-b border-slate-200 bg-slate-50 flex items-center gap-1">
              {(
                [
                  { id: "ALL", label: `All (${counts.all})` },
                  { id: "LAM", label: `LAM Stock (${counts.lam})` },
                  { id: "UNLAM", label: `UNLAM Loom (${counts.unlam})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStockFilter(tab.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                    stockFilter === tab.id
                      ? "bg-slate-900 text-white"
                      : "bg-white text-slate-600 border border-slate-200 hover:text-slate-900"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Search Header */}
            <div className="p-2 border-b border-slate-200 bg-white flex items-center gap-2">
              <Search className="h-3.5 w-3.5 text-slate-400 ml-1 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (filteredRolls.length > 0) {
                      handleSelect(filteredRolls[0]);
                    } else if (searchQuery.trim()) {
                      handleCustomSubmit();
                    }
                  } else if (e.key === "Escape") {
                    setIsOpen(false);
                  }
                }}
                placeholder="Search Roll #, Q001, Quality, Company, Loom..."
                className="w-full text-xs bg-transparent outline-hidden font-medium text-slate-800 placeholder:text-slate-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* Rolls List */}
            <div
              style={{ maxHeight: `${dropdownCoords.maxHeight - 88}px` }}
              className="overflow-y-auto divide-y divide-slate-100 p-1"
            >
              {filteredRolls.length === 0 ? (
                <div className="p-4 text-center">
                  <div className="text-xs text-slate-500 font-medium">No matching roll found</div>
                  {searchQuery.trim() && (
                    <button
                      type="button"
                      onClick={handleCustomSubmit}
                      className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Use Custom &ldquo;{searchQuery.trim()}&rdquo;</span>
                    </button>
                  )}
                </div>
              ) : (
                filteredRolls.map((roll) => {
                  const isSelected =
                    value && roll.rollNumber.toLowerCase() === value.trim().toLowerCase();
                  const isAlreadyUsed =
                    alreadySelectedRollNumbers.includes(roll.rollNumber) && !isSelected;

                  return (
                    <button
                      key={roll.id || roll.rollNumber}
                      type="button"
                      onClick={() => handleSelect(roll)}
                      className={`w-full text-left p-2 rounded-lg transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                        isSelected
                          ? "bg-slate-100 border border-slate-300"
                          : isAlreadyUsed
                          ? "opacity-60 hover:bg-slate-50"
                          : "hover:bg-slate-50"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                              roll.laminationState === "LAM"
                                ? "bg-slate-900 text-white border-slate-900"
                                : "bg-slate-100 text-slate-700 border-slate-300"
                            }`}
                          >
                            {roll.laminationState}
                          </span>
                          <span className="font-mono font-bold text-xs text-slate-900">
                            {roll.rollNumber}
                          </span>
                          {roll.loomNumber && (
                            <span className="text-[10px] font-semibold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded-sm">
                              Loom #{roll.loomNumber}
                            </span>
                          )}
                          <span className="text-[9px] font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-sm">
                            {formatPrintingMachineLabel(roll.sourceMachine)}
                          </span>
                          {isAlreadyUsed && (
                            <span className="text-[9px] font-bold text-slate-700 bg-slate-200 px-1 rounded-sm">
                              In Sheet
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-slate-800 truncate flex items-center gap-1.5">
                          {roll.qualityId && (
                            <span className="px-1 py-0.5 rounded bg-slate-200 text-slate-800 font-mono text-[9px] font-bold shrink-0">
                              {roll.qualityId}
                            </span>
                          )}
                          <span className="truncate">{roll.quality}</span>
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5 flex items-center justify-between gap-2">
                          <span>
                            {roll.rollMtr.toLocaleString()} m • {roll.netWeight.toFixed(1)} kg •{" "}
                            {roll.avgWeight.toFixed(1)} g/m
                          </span>
                          {(roll.companyName || roll.linkedParties.length > 0) && (
                            <span className="font-sans text-[10px] text-slate-600 truncate max-w-[150px]">
                              {roll.companyName
                                ? roll.unitName
                                  ? `${roll.companyName} - ${roll.unitName}`
                                  : roll.companyName
                                : roll.linkedParties[0].displayName}
                            </span>
                          )}
                        </div>
                      </div>

                      {isSelected && (
                        <Check className="h-4 w-4 text-slate-900 shrink-0 mr-1" />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="p-1.5 bg-slate-50 border-t border-slate-200 text-[10px] text-slate-500 flex items-center justify-between px-3">
              <span>
                {counts.lam} LAM • {counts.unlam} UNLAM (Printed Rolls)
              </span>
              <span className="font-mono">Esc to close</span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
