"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Search,
  SlidersHorizontal,
  RotateCcw,
  RefreshCw,
  FileCheck2,
  Ban,
  Printer,
  ExternalLink,
  Copy,
  Check,
  ChevronLeft,
  ChevronRight,
  X,
  Clock,
  ShieldAlert,
  CheckCircle2,
  History,
  MessageSquare,
  Download,
  Camera,
  ShieldCheck,
} from "lucide-react";
import { DocumentQrScannerModal } from "@/components/document-control/DocumentQrScannerModal";
import { buildDocumentVerifyPath } from "@/lib/document-control/qr-helper";
import {
  DOCUMENT_SOURCE_MODULES,
  DOCUMENT_TYPES,
  getDocumentTypeLabel,
  getSourceModuleLabel,
} from "@/lib/document-control/document-registry";
import {
  parseDocumentApiResponse,
  printHtmlViaIframe,
} from "@/lib/document-control/client-issue";

export interface IssuedDocumentRecord {
  id: string;
  docRef: string;
  baseRef: string;
  revision: number;
  sourceModule: string;
  docType: string;
  title: string;
  channel: string;
  status: "ISSUED" | "RETRACTED";
  businessDate: string | null;
  shiftName: string | null;
  machineNo: string | null;
  referenceTag: string | null;
  sourceEntityId: string | null;
  sourceUrl: string | null;
  summarySnapshot: Record<string, unknown> | null;
  issuedById: string | null;
  issuedByName: string | null;
  issuedByIp: string | null;
  issuedAt: string;
  retractedById: string | null;
  retractedByName: string | null;
  retractedAt: string | null;
  retractReason: string | null;
  authCode?: string | null;
  verifySig?: string | null;
}

export interface DocumentRevisionItem {
  id: string;
  docRef: string;
  revision: number;
  channel: string;
  status: "ISSUED" | "RETRACTED";
  issuedByName: string | null;
  issuedAt: string;
  retractedByName: string | null;
  retractedAt: string | null;
  retractReason: string | null;
  authCode?: string | null;
  verifySig?: string | null;
}

export interface DocumentListPayload {
  items: IssuedDocumentRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  stats: {
    totalAll: number;
    issuedCount: number;
    retractedCount: number;
    issuedTodayCount: number;
  };
  filterOptions: {
    issuers: { id: string; name: string }[];
  };
}

interface DocumentControlClientProps {
  initialData: DocumentListPayload;
  canRetract: boolean;
  initialRef?: string | null;
}

const RETRACT_PRESET_REASONS = [
  "Incorrect production weight / quantity",
  "Wrong shift or date selected",
  "Duplicate printout / superseded sheet",
  "Incorrect party / quality details",
  "Truck / Gate entry cancelled or corrected",
];

export function DocumentControlClient({
  initialData,
  canRetract,
  initialRef,
}: DocumentControlClientProps) {
  const [data, setData] = useState<DocumentListPayload>(initialData);
  const [loading, setLoading] = useState<boolean>(false);

  // Filters
  const [searchInput, setSearchInput] = useState<string>(initialRef || "");
  const [debouncedQuery, setDebouncedQuery] = useState<string>(initialRef || "");
  const [statusFilter, setStatusFilter] = useState<"" | "ISSUED" | "RETRACTED">("");
  const [moduleFilter, setModuleFilter] = useState<string>("");
  const [docTypeFilter, setDocTypeFilter] = useState<string>("");
  const [channelFilter, setChannelFilter] = useState<"" | "PRINT" | "PDF_DOWNLOAD" | "WHATSAPP_PDF">("");
  const [dateFrom, setDateFrom] = useState<string>("");
  const [dateTo, setDateTo] = useState<string>("");
  const [businessDateFrom, setBusinessDateFrom] = useState<string>("");
  const [businessDateTo, setBusinessDateTo] = useState<string>("");
  const [shiftFilter, setShiftFilter] = useState<string>("");
  const [issuerFilter, setIssuerFilter] = useState<string>("");
  const [showAdvancedFilters, setShowAdvancedFilters] = useState<boolean>(false);
  const [page, setPage] = useState<number>(initialData.pagination.page || 1);

  // Detail Drawer & Revisions
  const [selectedDoc, setSelectedDoc] = useState<IssuedDocumentRecord | null>(null);
  const [revisions, setRevisions] = useState<DocumentRevisionItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [copiedRef, setCopiedRef] = useState<string | null>(null);
  const [printingDocRef, setPrintingDocRef] = useState<string | null>(null);

  // Retract Modal State
  const [retractTarget, setRetractTarget] = useState<IssuedDocumentRecord | null>(null);
  const [retractReason, setRetractReason] = useState<string>("");
  const [retracting, setRetracting] = useState<boolean>(false);

  // QR Scanner Modal State
  const [scannerOpen, setScannerOpen] = useState<boolean>(false);
  const [scannedSigCheck, setScannedSigCheck] = useState<{
    docRef: string;
    providedSig: string;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Keyboard shortcut: `/` focuses search, `Escape` closes modals/drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (e.key === "/" && !isTyping) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape") {
        if (retractTarget) setRetractTarget(null);
        else if (selectedDoc) setSelectedDoc(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [retractTarget, selectedDoc]);

  // Debounce search query without triggering redundant page reset on mount
  useEffect(() => {
    const nextTrimmed = searchInput.trim();
    if (nextTrimmed === debouncedQuery) return;
    const timer = setTimeout(() => {
      setPage(1);
      setDebouncedQuery(nextTrimmed);
    }, 240);
    return () => clearTimeout(timer);
  }, [searchInput, debouncedQuery]);

  const fetchDocuments = useCallback(
    async (targetPage = page) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (debouncedQuery) params.set("q", debouncedQuery);
        if (statusFilter) params.set("status", statusFilter);
        if (moduleFilter) params.set("sourceModule", moduleFilter);
        if (docTypeFilter) params.set("docType", docTypeFilter);
        if (channelFilter) params.set("channel", channelFilter);
        if (dateFrom) params.set("dateFrom", dateFrom);
        if (dateTo) params.set("dateTo", dateTo);
        if (businessDateFrom) params.set("businessDateFrom", businessDateFrom);
        if (businessDateTo) params.set("businessDateTo", businessDateTo);
        if (shiftFilter.trim()) params.set("shiftName", shiftFilter.trim());
        if (issuerFilter) params.set("issuedById", issuerFilter);
        params.set("page", String(targetPage));
        params.set("limit", "25");

        const res = await fetch(`/api/documents?${params.toString()}`, {
          cache: "no-store",
        });
        const payload = await parseDocumentApiResponse<DocumentListPayload>(
          res,
          "Failed to load Document Register"
        );
        setData(payload);
      } catch (err: any) {
        toast.error(err?.message || "Failed to load issued documents");
      } finally {
        setLoading(false);
      }
    },
    [
      debouncedQuery,
      statusFilter,
      moduleFilter,
      docTypeFilter,
      channelFilter,
      dateFrom,
      dateTo,
      businessDateFrom,
      businessDateTo,
      shiftFilter,
      issuerFilter,
      page,
    ]
  );

  // Trigger refetch only when query/filter key changes after initial SSR render
  const initialQueryKey = JSON.stringify({
    q: initialRef || "",
    status: "",
    sourceModule: "",
    docType: "",
    channel: "",
    dateFrom: "",
    dateTo: "",
    businessDateFrom: "",
    businessDateTo: "",
    shiftName: "",
    issuedById: "",
    page: initialData.pagination.page || 1,
  });
  const lastQueryKeyRef = useRef<string>(initialQueryKey);

  useEffect(() => {
    const nextKey = JSON.stringify({
      q: debouncedQuery,
      status: statusFilter,
      sourceModule: moduleFilter,
      docType: docTypeFilter,
      channel: channelFilter,
      dateFrom,
      dateTo,
      businessDateFrom,
      businessDateTo,
      shiftName: shiftFilter.trim(),
      issuedById: issuerFilter,
      page,
    });
    if (nextKey === lastQueryKeyRef.current) return;
    lastQueryKeyRef.current = nextKey;
    void fetchDocuments(page);
  }, [
    fetchDocuments,
    debouncedQuery,
    statusFilter,
    moduleFilter,
    docTypeFilter,
    channelFilter,
    dateFrom,
    dateTo,
    businessDateFrom,
    businessDateTo,
    shiftFilter,
    issuerFilter,
    page,
  ]);

  const openDocumentDetail = useCallback(async (docOrRef: IssuedDocumentRecord | string) => {
    const docRef = typeof docOrRef === "string" ? docOrRef : docOrRef.docRef;
    if (typeof docOrRef !== "string") {
      setSelectedDoc(docOrRef);
    }
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(docRef)}`, {
        cache: "no-store",
      });
      const detail = await parseDocumentApiResponse<{
        document?: IssuedDocumentRecord;
        revisions?: DocumentRevisionItem[];
      }>(res, "Failed to inspect document");
      if (detail?.document) {
        setSelectedDoc(detail.document);
        setRevisions(detail.revisions || []);
      }
    } catch {
      // Keep optimistic drawer data if fetch fails
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  // Auto-open drawer if landed via ?ref=<DOC_REF>
  useEffect(() => {
    if (initialRef) {
      void openDocumentDetail(initialRef);
    }
  }, [initialRef, openDocumentDetail]);

  const handleResetFilters = () => {
    setSearchInput("");
    setDebouncedQuery("");
    setStatusFilter("");
    setModuleFilter("");
    setDocTypeFilter("");
    setChannelFilter("");
    setDateFrom("");
    setDateTo("");
    setBusinessDateFrom("");
    setBusinessDateTo("");
    setShiftFilter("");
    setIssuerFilter("");
    setPage(1);
  };

  const hasActiveFilters = Boolean(
    debouncedQuery ||
      statusFilter ||
      moduleFilter ||
      docTypeFilter ||
      channelFilter ||
      dateFrom ||
      dateTo ||
      businessDateFrom ||
      businessDateTo ||
      shiftFilter ||
      issuerFilter
  );

  const handleCopyDocRef = async (docRef: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      await navigator.clipboard.writeText(docRef);
      setCopiedRef(docRef);
      toast.success(`Copied ${docRef}`);
      setTimeout(() => setCopiedRef((prev) => (prev === docRef ? null : prev)), 1500);
    } catch {
      toast.error("Unable to copy to clipboard");
    }
  };

  const handlePrintCopy = async (doc: IssuedDocumentRecord, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (printingDocRef) return;

    setPrintingDocRef(doc.docRef);
    try {
      const res = await fetch(
        `/api/documents/${encodeURIComponent(doc.docRef)}/print`,
        {
          method: "GET",
          credentials: "include",
        }
      );
      const payload = await parseDocumentApiResponse<{
        docRef: string;
        status: "ISSUED" | "RETRACTED";
        isFallbackVerification: boolean;
        html: string;
      }>(res, "Failed to load printable document");

      if (payload.isFallbackVerification) {
        toast.info("Printing controlled verification sheet (legacy record without stored document snapshot).");
      }

      printHtmlViaIframe(payload.html, "plexi-doc-control-reprint-iframe", doc.docRef);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to print document copy");
    } finally {
      setPrintingDocRef(null);
    }
  };

  const handleConfirmRetract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!retractTarget) return;
    const reason = retractReason.trim();
    if (reason.length < 3) {
      toast.error("Please enter a retraction reason (at least 3 characters).");
      return;
    }

    setRetracting(true);
    try {
      const res = await fetch(
        `/api/documents/${encodeURIComponent(retractTarget.docRef)}/retract`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason }),
        }
      );
      const updatedDoc = await parseDocumentApiResponse<IssuedDocumentRecord>(
        res,
        "Failed to retract document"
      );

      toast.success(`Document ${retractTarget.docRef} retracted.`);
      setRetractTarget(null);
      setRetractReason("");

      // Update list & detail drawer cleanly without stale state
      if (selectedDoc?.docRef === updatedDoc.docRef) {
        setSelectedDoc(updatedDoc);
        void openDocumentDetail(updatedDoc.docRef);
      }
      void fetchDocuments(page);
    } catch (err: any) {
      toast.error(err?.message || "Failed to retract document");
    } finally {
      setRetracting(false);
    }
  };

  const formatTimestamp = (iso?: string | null) => {
    if (!iso) return "—";
    try {
      return format(new Date(iso), "dd MMM yyyy, hh:mm a");
    } catch {
      return iso;
    }
  };

  const startRow =
    data.pagination.total === 0
      ? 0
      : (data.pagination.page - 1) * data.pagination.limit + 1;
  const endRow = Math.min(
    data.pagination.total,
    data.pagination.page * data.pagination.limit
  );

  const handleQrDetected = (parsed: { docRef: string; sig?: string }) => {
    setScannerOpen(false);
    setScannedSigCheck(
      parsed.sig ? { docRef: parsed.docRef, providedSig: parsed.sig } : null
    );
    setSearchInput(parsed.docRef);
    setDebouncedQuery(parsed.docRef);
    setPage(1);
    void openDocumentDetail(parsed.docRef);
    toast.success(`Scanned ${parsed.docRef}`);
  };

  return (
    <div className="space-y-5 text-[#111111]">
      {/* Page Header */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
          Document Control
        </h1>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer"
          >
            <Camera className="h-3.5 w-3.5" />
            <span>Scan QR</span>
          </button>

          <button
            type="button"
            onClick={() => void fetchDocuments(page)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 self-start sm:self-auto px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Minimalist Flat KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Total Registered
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1">
            {data.stats.totalAll.toLocaleString()}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Active Issued
            </span>
            <span className="h-2 w-2 rounded-full bg-[#346538]" />
          </div>
          <div className="text-2xl font-bold font-mono text-[#346538] mt-1">
            {data.stats.issuedCount.toLocaleString()}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Retracted / Void
            </span>
            <span className="h-2 w-2 rounded-full bg-[#9F2F2D]" />
          </div>
          <div className="text-2xl font-bold font-mono text-[#9F2F2D] mt-1">
            {data.stats.retractedCount.toLocaleString()}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Issued Today
            </span>
            <Clock className="h-3.5 w-3.5 text-slate-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1">
            {data.stats.issuedTodayCount.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Primary Search & Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-2.5">
          {/* Doc Ref Instant Search */}
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by Doc Ref (e.g. LAM-PR-20261205-DAYSHIFT-R01), Roll, Truck, Slip No, or User..."
              className="w-full h-9 pl-9 pr-16 text-xs sm:text-sm border border-slate-200 rounded-md bg-white focus:outline-none focus:border-slate-900 font-mono placeholder:font-sans placeholder:text-slate-400"
            />
            {searchInput ? (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                title="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              <kbd className="hidden sm:inline-block absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-slate-50 border border-slate-200 rounded">
                /
              </kbd>
            )}
          </div>

          {/* Primary Facet Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value as "" | "ISSUED" | "RETRACTED");
              }}
              aria-label="Filter by Status"
              className="h-9 px-2.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:border-slate-900"
            >
              <option value="">All Statuses</option>
              <option value="ISSUED">Issued (Active)</option>
              <option value="RETRACTED">Retracted (Void)</option>
            </select>

            <select
              value={moduleFilter}
              onChange={(e) => {
                setPage(1);
                setModuleFilter(e.target.value);
              }}
              aria-label="Filter by Module"
              className="h-9 px-2.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:border-slate-900"
            >
              <option value="">All Modules</option>
              {DOCUMENT_SOURCE_MODULES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>

            <select
              value={docTypeFilter}
              onChange={(e) => {
                setPage(1);
                setDocTypeFilter(e.target.value);
              }}
              aria-label="Filter by Document Type"
              className="h-9 px-2.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:border-slate-900 max-w-[190px]"
            >
              <option value="">All Document Types</option>
              {DOCUMENT_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowAdvancedFilters((prev) => !prev)}
              className={`h-9 px-3 text-xs font-medium rounded-md border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                showAdvancedFilters
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>More Filters</span>
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="h-9 px-2.5 text-xs font-medium rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                title="Reset all filters"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Secondary Filters */}
        {showAdvancedFilters && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 pt-3 border-t border-slate-100">
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Channel
              </label>
              <select
                value={channelFilter}
                onChange={(e) => {
                  setPage(1);
                  setChannelFilter(e.target.value as "" | "PRINT" | "PDF_DOWNLOAD" | "WHATSAPP_PDF");
                }}
                className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-md bg-white"
              >
                <option value="">All Channels</option>
                <option value="PRINT">Print Copy</option>
                <option value="PDF_DOWNLOAD">Saved PDF</option>
                <option value="WHATSAPP_PDF">Legacy WhatsApp PDF</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Issued From
              </label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setPage(1);
                  setDateFrom(e.target.value);
                }}
                className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-md bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Issued To
              </label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setPage(1);
                  setDateTo(e.target.value);
                }}
                className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-md bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Business Date
              </label>
              <input
                type="date"
                value={businessDateFrom}
                onChange={(e) => {
                  setPage(1);
                  setBusinessDateFrom(e.target.value);
                  setBusinessDateTo(e.target.value);
                }}
                className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-md bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Shift
              </label>
              <input
                type="text"
                value={shiftFilter}
                onChange={(e) => {
                  setPage(1);
                  setShiftFilter(e.target.value);
                }}
                placeholder="Day Shift / Night..."
                className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-md bg-white"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Issued By
              </label>
              <select
                value={issuerFilter}
                onChange={(e) => {
                  setPage(1);
                  setIssuerFilter(e.target.value);
                }}
                className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-md bg-white"
              >
                <option value="">All Users</option>
                {data.filterOptions.issuers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Register Table (Desktop) + Cards (Mobile) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {data.items.length === 0 ? (
          <div className="p-12 text-center">
            <FileCheck2 className="h-9 w-9 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-semibold text-slate-800">
              {hasActiveFilters
                ? "No issued documents match these filters"
                : "No documents issued yet"}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="mt-4 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-4">Doc Ref</th>
                    <th className="py-2.5 px-4">Document &amp; Module</th>
                    <th className="py-2.5 px-4">Date / Scope / Tag</th>
                    <th className="py-2.5 px-4">Channel</th>
                    <th className="py-2.5 px-4">Issued</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {data.items.map((doc) => {
                    const isRetracted = doc.status === "RETRACTED";
                    return (
                      <tr
                        key={doc.id}
                        onClick={() => void openDocumentDetail(doc)}
                        className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`font-mono font-semibold text-xs ${
                                isRetracted ? "line-through text-slate-400" : "text-slate-900"
                              }`}
                            >
                              {doc.docRef}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => void handleCopyDocRef(doc.docRef, e)}
                              className="p-1 rounded hover:bg-slate-200/70 text-slate-400 hover:text-slate-700 cursor-pointer"
                              title="Copy Doc Ref"
                            >
                              {copiedRef === doc.docRef ? (
                                <Check className="h-3 w-3 text-[#346538]" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </td>

                        <td className="py-3 px-4 max-w-[260px]">
                          <div className="font-semibold text-slate-900 truncate">
                            {doc.title}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {getSourceModuleLabel(doc.sourceModule)} &bull; {getDocumentTypeLabel(doc.docType)}
                          </div>
                        </td>

                        <td className="py-3 px-4">
                          <div className="text-slate-800 font-medium">
                            {doc.businessDate || "—"}
                            {doc.shiftName ? ` • ${doc.shiftName}` : ""}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                            {[doc.machineNo, doc.referenceTag].filter(Boolean).join(" • ") || "—"}
                          </div>
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                            {doc.channel === "PDF_DOWNLOAD" ? (
                              <>
                                <Download className="h-3 w-3" />
                                <span>Saved PDF</span>
                              </>
                            ) : doc.channel === "WHATSAPP_PDF" ? (
                              <>
                                <MessageSquare className="h-3 w-3" />
                                <span>WhatsApp</span>
                              </>
                            ) : (
                              <>
                                <Printer className="h-3 w-3" />
                                <span>Print</span>
                              </>
                            )}
                          </span>
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-medium text-slate-800">
                            {doc.issuedByName || "ERP User"}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatTimestamp(doc.issuedAt)}
                          </div>
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          {isRetracted ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#FDEBEC] text-[#9F2F2D] border border-red-200/70">
                              <Ban className="h-2.5 w-2.5" />
                              Retracted
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#EDF3EC] text-[#346538] border border-emerald-200/70">
                              <CheckCircle2 className="h-2.5 w-2.5" />
                              Issued
                            </span>
                          )}
                        </td>

                        <td
                          className="py-3 px-4 whitespace-nowrap text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => handlePrintCopy(doc, e)}
                              disabled={printingDocRef === doc.docRef}
                              className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer disabled:opacity-50"
                              title="Print Controlled Copy"
                            >
                              {printingDocRef === doc.docRef ? "Printing..." : "Print Copy"}
                            </button>

                            {canRetract && !isRetracted && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRetractTarget(doc);
                                  setRetractReason("");
                                }}
                                className="px-2 py-1 text-[11px] font-medium rounded border border-red-200 bg-[#FDEBEC] hover:bg-red-100 text-[#9F2F2D] cursor-pointer"
                                title="Retract / Void this Doc Ref"
                              >
                                Retract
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

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-100">
              {data.items.map((doc) => {
                const isRetracted = doc.status === "RETRACTED";
                return (
                  <div
                    key={doc.id}
                    onClick={() => void openDocumentDetail(doc)}
                    className="p-4 space-y-2 hover:bg-slate-50/70 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`font-mono font-bold text-xs break-all ${
                          isRetracted ? "line-through text-slate-400" : "text-slate-900"
                        }`}
                      >
                        {doc.docRef}
                      </span>
                      {isRetracted ? (
                        <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-[#FDEBEC] text-[#9F2F2D]">
                          Retracted
                        </span>
                      ) : (
                        <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-[#EDF3EC] text-[#346538]">
                          Issued
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-semibold text-slate-800">{doc.title}</div>
                    <div className="text-[11px] text-slate-500">
                      {getSourceModuleLabel(doc.sourceModule)} &bull; {doc.businessDate || "—"} {doc.shiftName ? `• ${doc.shiftName}` : ""}
                    </div>
                    <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                      <span>{doc.issuedByName || "ERP User"} &bull; {formatTimestamp(doc.issuedAt)}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => handlePrintCopy(doc, e)}
                          disabled={printingDocRef === doc.docRef}
                          className="px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-700 font-medium disabled:opacity-50"
                        >
                          {printingDocRef === doc.docRef ? "Printing..." : "Print Copy"}
                        </button>
                        {canRetract && !isRetracted && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRetractTarget(doc);
                              setRetractReason("");
                            }}
                            className="px-2 py-0.5 rounded bg-[#FDEBEC] text-[#9F2F2D] font-semibold"
                          >
                            Retract
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pagination Footer */}
            <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500 bg-slate-50/40">
              <div>
                Showing <strong className="text-slate-900">{startRow}</strong>–
                <strong className="text-slate-900">{endRow}</strong> of{" "}
                <strong className="text-slate-900">{data.pagination.total}</strong>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={data.pagination.page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-2 font-mono text-slate-700">
                  Page {data.pagination.page} / {data.pagination.totalPages}
                </span>
                <button
                  type="button"
                  disabled={data.pagination.page >= data.pagination.totalPages || loading}
                  onClick={() => setPage((p) => Math.min(data.pagination.totalPages, p + 1))}
                  className="p-1.5 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Document Inspection & Revision Slide-Over Drawer */}
      {selectedDoc && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/35 backdrop-blur-[1px]">
          <div
            className="flex-1"
            onClick={() => setSelectedDoc(null)}
            aria-hidden="true"
          />
          <div className="w-full max-w-lg bg-white border-l border-slate-200 h-full flex flex-col overflow-hidden">
            {/* Drawer Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-slate-900 break-all">
                    {selectedDoc.docRef}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyDocRef(selectedDoc.docRef)}
                    className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 cursor-pointer"
                    title="Copy Doc Ref"
                  >
                    {copiedRef === selectedDoc.docRef ? (
                      <Check className="h-3.5 w-3.5 text-[#346538]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <h2 className="text-sm font-bold text-slate-900 mt-1">
                  {selectedDoc.title}
                </h2>
                <p className="text-xs text-slate-500">
                  {getSourceModuleLabel(selectedDoc.sourceModule)} &bull;{" "}
                  {getDocumentTypeLabel(selectedDoc.docType)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDoc(null)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {/* Scanned QR Signature Verification Banner */}
              {scannedSigCheck &&
                scannedSigCheck.docRef === selectedDoc.docRef &&
                selectedDoc.verifySig && (
                  <div
                    className={`p-3 rounded-lg border flex items-center gap-2 text-xs ${
                      scannedSigCheck.providedSig.toLowerCase() ===
                      selectedDoc.verifySig.toLowerCase()
                        ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                        : "border-rose-200 bg-rose-50 text-rose-900"
                    }`}
                  >
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <div>
                      <div className="font-bold text-[11px] uppercase tracking-wide">
                        {scannedSigCheck.providedSig.toLowerCase() ===
                        selectedDoc.verifySig.toLowerCase()
                          ? "QR Cryptographic Signature Verified"
                          : "QR Signature Mismatch"}
                      </div>
                      <div className="text-[11px] opacity-90">
                        {selectedDoc.authCode ? `Auth Code: ${selectedDoc.authCode}` : "Matched server record"}
                      </div>
                    </div>
                  </div>
                )}

              {/* Verification Status Banner */}
              {selectedDoc.status === "RETRACTED" ? (
                <div className="p-3.5 rounded-lg border border-red-200 bg-[#FDEBEC] text-[#9F2F2D] space-y-1">
                  <div className="flex items-center gap-1.5 font-bold uppercase tracking-wide text-[11px]">
                    <ShieldAlert className="h-4 w-4" />
                    <span>Retracted Document — Do Not Use</span>
                  </div>
                  <p className="text-xs font-medium">
                    Reason: {selectedDoc.retractReason || "No reason recorded"}
                  </p>
                  <p className="text-[11px] opacity-85">
                    Retracted by {selectedDoc.retractedByName || "Authorized User"} on{" "}
                    {formatTimestamp(selectedDoc.retractedAt)}
                  </p>
                </div>
              ) : (
                <div className="p-3.5 rounded-lg border border-emerald-200 bg-[#EDF3EC] text-[#346538] flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <div>
                    <div className="font-bold text-[11px] uppercase tracking-wide">
                      Active Controlled Copy (Rev R{String(selectedDoc.revision).padStart(2, "0")})
                    </div>
                    <div className="text-[11px] opacity-90">
                      Issued via{" "}
                      {selectedDoc.channel === "PDF_DOWNLOAD"
                        ? "Saved PDF"
                        : selectedDoc.channel === "WHATSAPP_PDF"
                        ? "WhatsApp PDF"
                        : "Print"}{" "}
                      on{" "}
                      {formatTimestamp(selectedDoc.issuedAt)}
                    </div>
                  </div>
                </div>
              )}

              {/* Core Metadata Grid */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/50">
                  <div className="text-[10px] font-semibold uppercase text-slate-500">Base Ref</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5 break-all">
                    {selectedDoc.baseRef}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/50">
                  <div className="text-[10px] font-semibold uppercase text-slate-500">Reference Tag</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {selectedDoc.referenceTag || "—"}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/50">
                  <div className="text-[10px] font-semibold uppercase text-slate-500">Business Date &amp; Shift</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {selectedDoc.businessDate || "—"} {selectedDoc.shiftName ? `• ${selectedDoc.shiftName}` : ""}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/50">
                  <div className="text-[10px] font-semibold uppercase text-slate-500">Machine / Line</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {selectedDoc.machineNo || "—"}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/50">
                  <div className="text-[10px] font-semibold uppercase text-slate-500">Issued By</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {selectedDoc.issuedByName || "ERP User"}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/50">
                  <div className="text-[10px] font-semibold uppercase text-slate-500">Client IP</div>
                  <div className="font-mono text-slate-700 mt-0.5">
                    {selectedDoc.issuedByIp || "—"}
                  </div>
                </div>
              </div>

              {/* Snapshot Metadata */}
              {selectedDoc.summarySnapshot &&
                Object.keys(selectedDoc.summarySnapshot).length > 0 && (
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Captured Issuance Snapshot
                    </div>
                    <div className="divide-y divide-slate-100">
                      {Object.entries(selectedDoc.summarySnapshot).map(([key, val]) => (
                        <div
                          key={key}
                          className="px-3 py-2 flex items-center justify-between gap-4"
                        >
                          <span className="text-slate-500 capitalize">
                            {key.replace(/([a-z])([A-Z])/g, "$1 $2")}
                          </span>
                          <span className="font-mono font-semibold text-slate-900 text-right">
                            {val === null || val === undefined ? "—" : String(val)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Revision History */}
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <History className="h-3 w-3" />
                    Revisions for {selectedDoc.baseRef}
                  </span>
                  {loadingDetail && (
                    <RefreshCw className="h-3 w-3 animate-spin text-slate-400" />
                  )}
                </div>
                <div className="divide-y divide-slate-100">
                  {revisions.length > 0 ? (
                    revisions.map((rev) => (
                      <button
                        key={rev.id}
                        type="button"
                        onClick={() => void openDocumentDetail(rev.docRef)}
                        className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 transition-colors cursor-pointer ${
                          rev.docRef === selectedDoc.docRef ? "bg-slate-50/90" : ""
                        }`}
                      >
                        <div>
                          <div className="font-mono font-semibold text-slate-900 flex items-center gap-1.5">
                            <span>R{String(rev.revision).padStart(2, "0")}</span>
                            <span className="text-slate-400">&bull;</span>
                            <span>{rev.docRef}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {rev.issuedByName || "User"} &bull; {formatTimestamp(rev.issuedAt)}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            rev.status === "RETRACTED"
                              ? "bg-[#FDEBEC] text-[#9F2F2D]"
                              : "bg-[#EDF3EC] text-[#346538]"
                          }`}
                        >
                          {rev.status}
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="px-3 py-3 text-slate-400 text-center">
                      Revision R{String(selectedDoc.revision).padStart(2, "0")}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Drawer Footer Actions */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handlePrintCopy(selectedDoc)}
                  disabled={printingDocRef === selectedDoc.docRef}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 cursor-pointer disabled:opacity-50"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>{printingDocRef === selectedDoc.docRef ? "Printing..." : "Print Copy"}</span>
                </button>

                <Link
                  href={buildDocumentVerifyPath(selectedDoc.docRef, selectedDoc.verifySig)}
                  target="_blank"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-800"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                  <span>Certificate</span>
                </Link>

                {selectedDoc.sourceUrl && (
                  <Link
                    href={selectedDoc.sourceUrl}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-800"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Open Source</span>
                  </Link>
                )}
              </div>

              {canRetract && selectedDoc.status === "ISSUED" && (
                <button
                  type="button"
                  onClick={() => {
                    setRetractTarget(selectedDoc);
                    setRetractReason("");
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#9F2F2D] hover:bg-red-800 text-white cursor-pointer"
                >
                  <Ban className="h-3.5 w-3.5" />
                  <span>Retract Document</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Retract Confirmation Modal */}
      {retractTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-[1px]">
          <form
            onSubmit={handleConfirmRetract}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#9F2F2D]">
                <Ban className="h-4 w-4" />
                <h3 className="text-sm font-bold text-slate-900">
                  Retract Issued Document
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRetractTarget(null)}
                className="p-1 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-mono font-bold text-slate-900">
                  {retractTarget.docRef}
                </div>
                <div className="text-slate-600">{retractTarget.title}</div>
                <div className="text-[11px] text-slate-500">
                  Retracting marks this issued printout/PDF as <strong>RETRACTED</strong> in Document Control without modifying the underlying submitted report.
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  Quick Reasons
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {RETRACT_PRESET_REASONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRetractReason(preset)}
                      className="px-2 py-1 text-[11px] rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Mandatory Retraction Reason <span className="text-red-600">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={retractReason}
                  onChange={(e) => setRetractReason(e.target.value)}
                  placeholder="Explain why this issued document reference is being retracted..."
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-slate-900 resize-none"
                />
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRetractTarget(null)}
                disabled={retracting}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={retracting || retractReason.trim().length < 3}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#9F2F2D] hover:bg-red-800 text-white disabled:opacity-50 cursor-pointer"
              >
                {retracting ? "Retracting..." : "Confirm Retraction"}
              </button>
            </div>
          </form>
        </div>
      )}
      <DocumentQrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleQrDetected}
      />
    </div>
  );
}
