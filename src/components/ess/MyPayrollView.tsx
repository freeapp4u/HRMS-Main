import React, { useState, useMemo, useEffect } from "react";
import {
  User,
  Employee,
  Department,
  Payslip,
  PayrollRecord,
  EmployeeSalaryStructure,
  SalaryAdjustmentRequest,
  TaxConfiguration,
  CompanyConfig,
  ModulePermission,
} from "../../types";
import {
  FileText,
  TrendingUp,
  Percent,
  Download,
  Lock,
  AlertCircle,
  Eye,
  CheckCircle2,
  Clock,
  Info,
} from "lucide-react";
import { resolveOwnEmployeeRecord, UNAUTHORIZED_EMPLOYEE_RECORD_MSG } from "../../utils/rbacUtils";
import ReportPrintButton from "../reports/ReportPrintButton";
import ReportPDFExportButton from "../reports/ReportPDFExportButton";
import { formatReportDateTime, getCompanyLogoUrl, ReportExportPayload } from "../../utils/reportBranding";

interface MyPayrollViewProps {
  currentUser: User | null;
  employees: Employee[];
  departments?: Department[];
  payslips: Payslip[];
  payrollRecords: PayrollRecord[];
  salaryStructures: EmployeeSalaryStructure[];
  salaryAdjustments?: SalaryAdjustmentRequest[];
  taxConfig: TaxConfiguration;
  companyConfig: CompanyConfig;
  permissions?: ModulePermission;
  initialSubTab?: string;
  requestedEmployeeId?: string | null;
  syncError?: string | null;
  onLogPayslipAccess?: (
    action: "View Payslip" | "Download Payslip" | "Print Payslip" | "View Approved Salary Record",
    referenceId: string,
    referenceLabel: string
  ) => void;
}

const SUBTABS = [
  { id: "payslips", label: "Payslip", icon: FileText },
  { id: "salary_history", label: "Salary History", icon: TrendingUp },
  { id: "tax_deductions", label: "Tax and Deductions", icon: Percent },
  { id: "download_payslip", label: "Download Payslip", icon: Download },
];

export default function MyPayrollView({
  currentUser,
  employees,
  departments = [],
  payslips,
  payrollRecords,
  salaryStructures,
  salaryAdjustments = [],
  taxConfig,
  companyConfig,
  permissions,
  initialSubTab,
  requestedEmployeeId,
  syncError = null,
  onLogPayslipAccess,
}: MyPayrollViewProps) {
  const canExport = permissions ? permissions.actions.export : true;

  const myEmployee = useMemo(
    () => resolveOwnEmployeeRecord(currentUser, employees),
    [currentUser, employees]
  );

  const isUnauthorizedTarget = Boolean(
    requestedEmployeeId && (!myEmployee || requestedEmployeeId !== myEmployee.employeeId)
  );

  const visibleTabs = SUBTABS.filter((t) => !permissions || permissions.submenus[t.id] !== false);
  const [activeSubTab, setActiveSubTab] = useState<string>(() => {
    if (initialSubTab && visibleTabs.some((t) => t.id === initialSubTab)) return initialSubTab;
    return visibleTabs[0]?.id || "payslips";
  });

  useEffect(() => {
    if (initialSubTab && visibleTabs.some((t) => t.id === initialSubTab)) {
      setActiveSubTab(initialSubTab);
    } else if (!visibleTabs.some((t) => t.id === activeSubTab) && visibleTabs[0]) {
      setActiveSubTab(visibleTabs[0].id);
    }
  }, [initialSubTab, permissions]);

  const myPayslips = useMemo(() => {
    if (!myEmployee) return [];
    return payslips
      .filter((p) => p.employeeId === myEmployee.employeeId)
      .sort((a, b) => (b.paymentDate || b.generatedDate).localeCompare(a.paymentDate || a.generatedDate));
  }, [payslips, myEmployee]);

  const myPayrollRecords = useMemo(() => {
    if (!myEmployee) return [];
    return payrollRecords
      .filter((r) => !r.isDeleted && r.employeeId === myEmployee.employeeId)
      .sort((a, b) => (b.calculatedDate || "").localeCompare(a.calculatedDate || ""));
  }, [payrollRecords, myEmployee]);

  const myStructure = useMemo(
    () => (myEmployee ? salaryStructures.find((s) => s.employeeId === myEmployee.employeeId) : undefined),
    [salaryStructures, myEmployee]
  );

  // Strictly only show Approved adjustments belonging to the authenticated employee
  const myApprovedAdjustments = useMemo(() => {
    if (!myEmployee) return [];
    return salaryAdjustments
      .filter((a) => a.employeeId === myEmployee.employeeId && a.status === "Approved")
      .sort((a, b) =>
        (b.appliedDate || b.approvalDate || b.effectiveDate).localeCompare(
          a.appliedDate || a.approvalDate || a.effectiveDate
        )
      );
  }, [salaryAdjustments, myEmployee]);

  const latestAppliedAdjustment = useMemo(
    () => myApprovedAdjustments.find((a) => a.applicationStatus === "Applied") || null,
    [myApprovedAdjustments]
  );

  const scheduledApprovedAdjustment = useMemo(
    () => myApprovedAdjustments.find((a) => a.applicationStatus === "Scheduled") || null,
    [myApprovedAdjustments]
  );

  const [detailMode, setDetailMode] = useState<"payslip" | "approved_record">("payslip");
  const [selectedPayslip, setSelectedPayslip] = useState<Payslip | null>(myPayslips[0] || null);

  useEffect(() => {
    if (myPayslips.length > 0 && !selectedPayslip) {
      setSelectedPayslip(myPayslips[0]);
    }
    if (latestAppliedAdjustment && myPayslips.length === 0) {
      setDetailMode("approved_record");
    } else if (!selectedPayslip && latestAppliedAdjustment) {
      setDetailMode("approved_record");
    } else if (selectedPayslip && myPayslips.length > 0 && detailMode === "approved_record" && !latestAppliedAdjustment) {
      setDetailMode("payslip");
    }
  }, [myPayslips, selectedPayslip, latestAppliedAdjustment]);

  // Combine RevisionHistory + Approved Adjustments for unified salary progression timeline
  const revisionRows = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        effectiveDate: string;
        adjustmentType: string;
        previousBasicSalary: number | null;
        newBasicSalary: number;
        difference: number | null;
        percentageChange: number | null;
        reason: string;
        approvedBy: string;
        approvalDate: string;
        status: string;
      }
    >();

    myApprovedAdjustments.forEach((adj) => {
      map.set(adj.id, {
        id: adj.id,
        effectiveDate: adj.effectiveDate,
        adjustmentType: adj.adjustmentType,
        previousBasicSalary: adj.currentBasicSalary,
        newBasicSalary: adj.proposedBasicSalary,
        difference: adj.salaryDifference,
        percentageChange: adj.percentageChange,
        reason: adj.reason,
        approvedBy: adj.approvedByName || adj.approvedBy || "-",
        approvalDate: adj.approvalDate || adj.updatedDate,
        status: adj.applicationStatus === "Applied" ? "Applied" : adj.applicationStatus,
      });
    });

    (myStructure?.revisionHistory || []).forEach((rev) => {
      const key = rev.adjustmentRequestId || rev.id;
      if (!map.has(key)) {
        map.set(key, {
          id: key,
          effectiveDate: rev.effectiveDate,
          adjustmentType: rev.adjustmentType || "Salary Revision",
          previousBasicSalary: rev.previousBasicSalary ?? null,
          newBasicSalary: rev.newBasicSalary ?? rev.basicSalary,
          difference: rev.salaryDifference ?? null,
          percentageChange: rev.percentageChange ?? null,
          reason: rev.reason,
          approvedBy: rev.approvedBy || rev.updatedBy || "-",
          approvalDate: rev.approvalDate || rev.updatedDate,
          status: rev.status || "Applied",
        });
      }
    });

    return Array.from(map.values()).sort((a, b) =>
      (b.effectiveDate || "").localeCompare(a.effectiveDate || "")
    );
  }, [myApprovedAdjustments, myStructure]);

  if (isUnauthorizedTarget) {
    return (
      <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 flex items-start gap-3 text-rose-800">
        <Lock className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
        <div>
          <h2 className="text-sm font-black">Access Restricted</h2>
          <p className="text-xs font-semibold mt-1">{UNAUTHORIZED_EMPLOYEE_RECORD_MSG}</p>
        </div>
      </div>
    );
  }

  if (!myEmployee) {
    return (
      <div className="space-y-4">
        {syncError && (
          <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-xl px-4 py-3 text-xs font-semibold flex items-start gap-2">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{syncError}</span>
          </div>
        )}
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
          <AlertCircle className="h-8 w-8 text-amber-500 mx-auto" />
          <h2 className="text-sm font-bold text-slate-800">Payroll Self-Service Unavailable</h2>
          <p className="text-xs text-slate-500">Your account is not linked to an active Employee Master record.</p>
        </div>
      </div>
    );
  }

  const fmt = (n: number) =>
    `${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB`;

  const departmentName =
    departments.find((d) => d.id === myEmployee.departmentId)?.name ||
    myPayslips[0]?.department ||
    myPayrollRecords[0]?.departmentName ||
    myEmployee.departmentId ||
    "General";

  const approvedBasicSalary =
    myStructure?.basicSalary ?? latestAppliedAdjustment?.proposedBasicSalary ?? 0;

  const configuredAllowances = myStructure
    ? [
        { name: "Position Allowance", amount: myStructure.positionAllowance || 0 },
        { name: "Transport Allowance", amount: myStructure.transportAllowance || 0 },
        { name: "Housing Allowance", amount: myStructure.housingAllowance || 0 },
        { name: "Responsibility Allowance", amount: myStructure.responsibilityAllowance || 0 },
        { name: "Telephone Allowance", amount: myStructure.telephoneAllowance || 0 },
      ].filter((a) => a.amount > 0)
    : [];

  const totalConfiguredGross =
    approvedBasicSalary + configuredAllowances.reduce((acc, a) => acc + a.amount, 0);

  const latestPayslipCoversAdjustment = Boolean(
    latestAppliedAdjustment &&
      myPayslips[0] &&
      (myPayslips[0].paymentDate >= latestAppliedAdjustment.effectiveDate ||
        myPayslips[0].generatedDate >= (latestAppliedAdjustment.appliedDate || ""))
  );

  const hasApprovedRecordToShow = Boolean(latestAppliedAdjustment || myStructure);

  const approvedRecordNotice =
    "Official Basic Salary and configured allowances above reflect your approved official salary record. Statutory deductions (Income Tax, Employee Pension) and Net Take-Home Pay are calculated only when the monthly payroll run is processed and approved.";

  const buildPayslipPayload = (ps: Payslip): ReportExportPayload => ({
    reportTitle: `Official Employee Payslip — ${ps.payrollPeriodName}`,
    reportSubtitle: `Ref: ${ps.payslipRefNo} • Employee ID: ${ps.employeeId}`,
    reportingPeriod: ps.payrollPeriodName,
    departmentOrUnit: ps.department,
    filePrefix: `Payslip_${ps.employeeId}_${ps.payrollPeriodName.replace(/\s+/g, "_")}`,
    generatedAt: formatReportDateTime(),
    generatedBy: currentUser?.fullName || ps.employeeName,
    orientation: "portrait",
    columns: [
      { header: "Component", align: "left" },
      { header: "Amount (ETB)", align: "right" },
    ],
    rows: [
      ...ps.earningsBreakdown.map((e) => [`Earning: ${e.name}`, fmt(e.amount)]),
      ...ps.deductionsBreakdown.map((d) => [`Deduction: ${d.name}`, `(${fmt(d.amount)})`]),
    ],
    payslipData: {
      employeeName: ps.employeeName,
      employeeId: ps.employeeId,
      position: ps.position,
      department: ps.department,
      periodName: ps.payrollPeriodName,
      paymentDate: ps.paymentDate,
      refNo: ps.payslipRefNo,
      earnings: ps.earningsBreakdown,
      deductions: ps.deductionsBreakdown,
      grossSalary: ps.grossSalary,
      totalDeductions: ps.totalDeductions,
      netSalary: ps.netSalary,
      employerPension: ps.employerPension,
      currency: "ETB",
    },
  });

  const buildApprovedSalaryPayload = (): ReportExportPayload => {
    const rev = myStructure?.revisionHistory?.[0];
    const adjRef = latestAppliedAdjustment?.requestRefNo || rev?.adjustmentRequestId || "OFFICIAL_SALARY";
    const adjType = latestAppliedAdjustment?.adjustmentType || rev?.adjustmentType || "Official Salary Record";
    const effDate = latestAppliedAdjustment?.effectiveDate || myStructure?.effectiveDate || "-";
    const appDate = latestAppliedAdjustment?.approvalDate || rev?.approvalDate || "-";
    const procDate = latestAppliedAdjustment?.appliedDate || rev?.processingDate || myStructure?.updatedDate || "-";
    const approverName =
      latestAppliedAdjustment?.approvedByName ||
      latestAppliedAdjustment?.approvedBy ||
      rev?.approvedBy ||
      myStructure?.updatedBy ||
      "HR Administration";

    return {
      reportTitle: "Approved Employee Salary Record",
      reportSubtitle: `Ref: ${adjRef} • Effective Date: ${effDate}`,
      reportingPeriod: `Effective ${effDate}`,
      departmentOrUnit: departmentName,
      filePrefix: `Approved_Salary_${myEmployee.employeeId}_${effDate}`,
      generatedAt: formatReportDateTime(),
      generatedBy: currentUser?.fullName || myEmployee.fullName,
      referenceNo: adjRef,
      orientation: "portrait",
      columns: [
        { header: "Salary Component", align: "left" },
        { header: "Approved Amount (ETB)", align: "right" },
      ],
      rows: [
        ["Approved Official Basic Salary", fmt(approvedBasicSalary)],
        ...configuredAllowances.map((a) => [a.name, fmt(a.amount)]),
      ],
      approvedSalaryData: {
        employeeName: myEmployee.fullName,
        employeeId: myEmployee.employeeId,
        department: departmentName,
        position: myEmployee.position,
        refNo: adjRef,
        adjustmentType: adjType,
        effectiveDate: effDate,
        approvalDate: appDate,
        processingDate: procDate,
        approvedBy: approverName,
        approvalStatus: "Approved",
        applicationStatus: latestAppliedAdjustment?.applicationStatus || "Applied",
        basicSalary: approvedBasicSalary,
        allowances: configuredAllowances,
        totalConfiguredGross,
        currency: "ETB",
        noticeText: approvedRecordNotice,
      },
    };
  };

  const latestPayroll = myPayrollRecords[0];

  return (
    <div className="space-y-6">
      {syncError && (
        <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-xl px-4 py-3 text-xs font-semibold flex items-start gap-2">
          <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{syncError}</span>
        </div>
      )}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
        <div>
          <h1 className="text-lg font-extrabold text-slate-800">My Payroll</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Strictly read-only access to your official Payslip statements, approved salary updates, salary history, and statutory deductions.
          </p>
        </div>
        <span className="text-[10px] font-bold uppercase px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 flex items-center gap-1.5">
          <Lock className="h-3.5 w-3.5 text-primary-custom" />
          Read-Only Personal Payroll
        </span>
      </div>

      {/* Approved & Applied / Scheduled Salary Adjustment Banner on Payslip */}
      {activeSubTab === "payslips" && latestAppliedAdjustment && !latestPayslipCoversAdjustment && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="text-xs space-y-0.5">
              <p className="font-extrabold text-emerald-900">
                Approved Salary Update Applied ({latestAppliedAdjustment.adjustmentType})
              </p>
              <p className="text-emerald-800">
                Effective <strong>{latestAppliedAdjustment.effectiveDate}</strong> • Official Basic Salary:{" "}
                <strong>{fmt(approvedBasicSalary)}</strong> (Approved on{" "}
                {latestAppliedAdjustment.approvalDate || "-"})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setDetailMode("approved_record");
              onLogPayslipAccess?.(
                "View Approved Salary Record",
                latestAppliedAdjustment.id,
                latestAppliedAdjustment.requestRefNo
              );
            }}
            className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg shrink-0"
          >
            View Approved Salary Record
          </button>
        </div>
      )}

      {activeSubTab === "payslips" && scheduledApprovedAdjustment && (
        <div className="bg-sky-50 border border-sky-200 rounded-xl p-4 flex items-start gap-3 text-xs text-sky-900">
          <Clock className="h-5 w-5 text-sky-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-extrabold">
              Upcoming Approved Salary Adjustment Scheduled ({scheduledApprovedAdjustment.adjustmentType})
            </p>
            <p className="mt-0.5 text-sky-800">
              Your approved salary adjustment (Ref: {scheduledApprovedAdjustment.requestRefNo}) is scheduled to take effect automatically on{" "}
              <strong>{scheduledApprovedAdjustment.effectiveDate}</strong>.
            </p>
          </div>
        </div>
      )}

      {/* 1. Payslip */}
      {activeSubTab === "payslips" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3 shadow-2xs">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-500">
              Official Payslip &amp; Approved Salary ({myPayslips.length + (hasApprovedRecordToShow ? 1 : 0)})
            </h2>

            {hasApprovedRecordToShow && (
              <button
                type="button"
                onClick={() => {
                  setDetailMode("approved_record");
                  onLogPayslipAccess?.(
                    "View Approved Salary Record",
                    latestAppliedAdjustment?.id || myStructure?.id || myEmployee.employeeId,
                    latestAppliedAdjustment?.requestRefNo || "Current Approved Salary"
                  );
                }}
                className={`w-full text-left p-3.5 rounded-xl border transition-all flex items-center justify-between ${
                  detailMode === "approved_record"
                    ? "bg-emerald-700 text-white border-emerald-700 shadow-sm"
                    : "bg-emerald-50/70 hover:bg-emerald-100/70 border-emerald-200 text-slate-800"
                }`}
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded ${
                        detailMode === "approved_record"
                          ? "bg-white/20 text-white"
                          : "bg-emerald-200 text-emerald-900"
                      }`}
                    >
                      Approved Salary
                    </span>
                    <p className="text-xs font-extrabold">
                      {latestAppliedAdjustment
                        ? latestAppliedAdjustment.adjustmentType
                        : "Official Salary Structure"}
                    </p>
                  </div>
                  <p
                    className={`text-[10px] mt-1 ${
                      detailMode === "approved_record" ? "text-emerald-100" : "text-slate-600"
                    }`}
                  >
                    Effective: {latestAppliedAdjustment?.effectiveDate || myStructure?.effectiveDate || "-"} • Applied
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-black">{fmt(approvedBasicSalary)}</p>
                  <span
                    className={`text-[10px] font-semibold inline-flex items-center gap-1 ${
                      detailMode === "approved_record" ? "text-amber-200" : "text-emerald-700"
                    }`}
                  >
                    <Eye className="h-3 w-3" /> View
                  </span>
                </div>
              </button>
            )}

            {myPayslips.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                {hasApprovedRecordToShow
                  ? "No monthly payroll payslip has been issued after this period yet. Use the Approved Salary record above to view your current official salary."
                  : "No payslips have been issued for your Employee ID yet."}
              </p>
            ) : (
              <div className="space-y-2 max-h-[380px] overflow-y-auto">
                {myPayslips.map((ps) => {
                  const active = detailMode === "payslip" && selectedPayslip?.id === ps.id;
                  return (
                    <button
                      key={ps.id}
                      type="button"
                      onClick={() => {
                        setSelectedPayslip(ps);
                        setDetailMode("payslip");
                        onLogPayslipAccess?.("View Payslip", ps.id, ps.payslipRefNo || ps.payrollPeriodName);
                      }}
                      className={`w-full text-left p-3.5 rounded-xl border transition-all flex items-center justify-between ${
                        active
                          ? "bg-primary-custom text-white border-primary-custom shadow-sm"
                          : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                      }`}
                    >
                      <div>
                        <p className="text-xs font-extrabold">{ps.payrollPeriodName}</p>
                        <p className={`text-[10px] ${active ? "text-white/80" : "text-slate-500"}`}>
                          Pay Date: {ps.paymentDate} • Ref: {ps.payslipRefNo}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs font-black">{fmt(ps.netSalary)}</p>
                        <span
                          className={`text-[10px] font-semibold inline-flex items-center gap-1 ${
                            active ? "text-accent-custom" : "text-primary-custom"
                          }`}
                        >
                          <Eye className="h-3 w-3" /> View
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-2xs">
            {detailMode === "approved_record" && hasApprovedRecordToShow ? (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-3">
                    <img
                      src={getCompanyLogoUrl(companyConfig)}
                      alt="Ethiopian Reinsurance S.C. Logo"
                      className="h-11 w-auto max-w-[90px] object-contain rounded shrink-0"
                      referrerPolicy="no-referrer"
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-extrabold text-slate-800">
                          Approved Employee Salary Record
                        </h3>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                          Approved &amp; Applied
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {myEmployee.fullName} ({myEmployee.employeeId}) • {myEmployee.position} • {departmentName}
                      </p>
                    </div>
                  </div>
                  {canExport && (
                    <div className="flex items-center gap-2">
                      <ReportPrintButton
                        printData={() => {
                          onLogPayslipAccess?.(
                            "Print Payslip",
                            latestAppliedAdjustment?.id || myStructure?.id || myEmployee.employeeId,
                            latestAppliedAdjustment?.requestRefNo || "Approved Salary Record"
                          );
                          return buildApprovedSalaryPayload();
                        }}
                        companyConfig={companyConfig}
                        orientation="portrait"
                        label="Print"
                      />
                      <ReportPDFExportButton
                        reportData={() => {
                          onLogPayslipAccess?.(
                            "Download Payslip",
                            latestAppliedAdjustment?.id || myStructure?.id || myEmployee.employeeId,
                            latestAppliedAdjustment?.requestRefNo || "Approved Salary Record"
                          );
                          return buildApprovedSalaryPayload();
                        }}
                        companyConfig={companyConfig}
                        orientation="portrait"
                        label="Export PDF"
                      />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400">Adjustment Category</span>
                    <p className="font-bold text-slate-800 mt-0.5">
                      {latestAppliedAdjustment?.adjustmentType ||
                        myStructure?.revisionHistory?.[0]?.adjustmentType ||
                        "Official Salary Record"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400">Effective Date</span>
                    <p className="font-bold text-primary-custom mt-0.5">
                      {latestAppliedAdjustment?.effectiveDate || myStructure?.effectiveDate || "-"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400">Approved By</span>
                    <p className="font-bold text-slate-800 mt-0.5">
                      {latestAppliedAdjustment?.approvedByName ||
                        latestAppliedAdjustment?.approvedBy ||
                        myStructure?.revisionHistory?.[0]?.approvedBy ||
                        "HR Administration"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400">Approval Date</span>
                    <p className="font-semibold text-slate-700 mt-0.5">
                      {latestAppliedAdjustment?.approvalDate ||
                        myStructure?.revisionHistory?.[0]?.approvalDate ||
                        "-"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400">Processing / Applied Date</span>
                    <p className="font-semibold text-slate-700 mt-0.5">
                      {latestAppliedAdjustment?.appliedDate ||
                        myStructure?.revisionHistory?.[0]?.processingDate ||
                        myStructure?.updatedDate ||
                        "-"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-400">Reference</span>
                    <p className="font-semibold text-slate-700 mt-0.5">
                      {latestAppliedAdjustment?.requestRefNo ||
                        myStructure?.revisionHistory?.[0]?.adjustmentRequestId ||
                        "Official Record"}
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-emerald-50/40 border border-emerald-200 space-y-2 text-xs">
                  <h4 className="font-black uppercase text-[10px] text-emerald-700">
                    Approved Official Salary Breakdown
                  </h4>
                  <div className="flex justify-between">
                    <span className="font-semibold text-slate-700">Approved Basic Salary</span>
                    <span className="font-black text-slate-900">{fmt(approvedBasicSalary)}</span>
                  </div>
                  {configuredAllowances.map((a) => (
                    <div key={a.name} className="flex justify-between">
                      <span className="text-slate-600">{a.name}</span>
                      <span className="font-bold text-slate-800">{fmt(a.amount)}</span>
                    </div>
                  ))}
                  <div className="pt-2 border-t border-emerald-200 flex justify-between font-black text-emerald-900">
                    <span>Total Configured Gross Salary</span>
                    <span>{fmt(totalConfiguredGross)}</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
                  <Info className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold">Statutory Tax &amp; Deductions Pending Final Payroll Run</p>
                    <p className="text-[11px] text-amber-800">{approvedRecordNotice}</p>
                  </div>
                </div>
              </>
            ) : selectedPayslip ? (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-3">
                    <img
                      src={getCompanyLogoUrl(companyConfig)}
                      alt="Ethiopian Reinsurance S.C. Logo"
                      className="h-11 w-auto max-w-[90px] object-contain rounded shrink-0"
                      referrerPolicy="no-referrer"
                    />
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-800">
                        Payslip Detail — {selectedPayslip.payrollPeriodName}
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        {selectedPayslip.employeeName} ({selectedPayslip.employeeId}) • {selectedPayslip.position}
                      </p>
                    </div>
                  </div>
                  {canExport && (
                    <div className="flex items-center gap-2">
                      <ReportPrintButton
                        printData={() => {
                          onLogPayslipAccess?.(
                            "Print Payslip",
                            selectedPayslip.id,
                            selectedPayslip.payslipRefNo || selectedPayslip.payrollPeriodName
                          );
                          return buildPayslipPayload(selectedPayslip);
                        }}
                        companyConfig={companyConfig}
                        orientation="portrait"
                        label="Print"
                      />
                      <ReportPDFExportButton
                        reportData={() => {
                          onLogPayslipAccess?.(
                            "Download Payslip",
                            selectedPayslip.id,
                            selectedPayslip.payslipRefNo || selectedPayslip.payrollPeriodName
                          );
                          return buildPayslipPayload(selectedPayslip);
                        }}
                        companyConfig={companyConfig}
                        orientation="portrait"
                        label="Export PDF"
                      />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-4 rounded-xl bg-emerald-50/40 border border-emerald-200 space-y-2">
                    <h4 className="font-black uppercase text-[10px] text-emerald-700">Earnings Breakdown</h4>
                    {selectedPayslip.earningsBreakdown.map((item, idx) => (
                      <div key={idx} className="flex justify-between">
                        <span className="text-slate-600">{item.name}</span>
                        <span className="font-bold text-slate-800">{fmt(item.amount)}</span>
                      </div>
                    ))}
                    <div className="pt-2 border-t border-emerald-200 flex justify-between font-black text-emerald-800">
                      <span>Gross Salary</span>
                      <span>{fmt(selectedPayslip.grossSalary)}</span>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-rose-50/40 border border-rose-200 space-y-2">
                    <h4 className="font-black uppercase text-[10px] text-rose-700">Deductions Breakdown</h4>
                    {selectedPayslip.deductionsBreakdown.map((item, idx) => (
                      <div key={idx} className="flex justify-between">
                        <span className="text-slate-600">{item.name}</span>
                        <span className="font-bold text-slate-800">{fmt(item.amount)}</span>
                      </div>
                    ))}
                    <div className="pt-2 border-t border-rose-200 flex justify-between font-black text-rose-800">
                      <span>Total Deductions</span>
                      <span>{fmt(selectedPayslip.totalDeductions)}</span>
                    </div>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-primary-custom text-white flex items-center justify-between">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-white/75">Net Take-Home Pay</span>
                    <p className="text-xs text-white/80">
                      Employer Pension Contribution (11%): {fmt(selectedPayslip.employerPension)}
                    </p>
                  </div>
                  <span className="text-xl font-black text-accent-custom">{fmt(selectedPayslip.netSalary)}</span>
                </div>
              </>
            ) : (
              <div className="py-12 text-center text-xs text-slate-400">
                Select an official payslip or your approved salary record from the list to inspect details.
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. Salary History */}
      {activeSubTab === "salary_history" && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 shadow-2xs">
            <h2 className="text-sm font-extrabold text-slate-800">
              Current Official Compensation &amp; Approved Salary Adjustments
            </h2>
            {myStructure ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div className="p-3 bg-slate-50 border rounded-lg">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Basic Salary</span>
                  <p className="font-black text-slate-800 mt-1">{fmt(myStructure.basicSalary)}</p>
                </div>
                <div className="p-3 bg-slate-50 border rounded-lg">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Position Allowance</span>
                  <p className="font-bold text-slate-800 mt-1">{fmt(myStructure.positionAllowance)}</p>
                </div>
                <div className="p-3 bg-slate-50 border rounded-lg">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Transport Allowance</span>
                  <p className="font-bold text-slate-800 mt-1">{fmt(myStructure.transportAllowance)}</p>
                </div>
                <div className="p-3 bg-slate-50 border rounded-lg">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Effective Date</span>
                  <p className="font-bold text-primary-custom mt-1">{myStructure.effectiveDate}</p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-400">No active salary structure record found.</p>
            )}

            {revisionRows.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">
                  Approved Salary Revision History
                </h3>
                <div className="border rounded-lg overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b text-[10px] font-black uppercase text-slate-500">
                        <th className="px-4 py-2.5">Effective Date</th>
                        <th className="px-4 py-2.5">Type</th>
                        <th className="px-4 py-2.5 text-right">Previous Basic</th>
                        <th className="px-4 py-2.5 text-right">Approved New Basic</th>
                        <th className="px-4 py-2.5 text-right">Change</th>
                        <th className="px-4 py-2.5">Approved By</th>
                        <th className="px-4 py-2.5 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {revisionRows.map((rev) => (
                        <tr key={rev.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-bold text-primary-custom">{rev.effectiveDate}</td>
                          <td className="px-4 py-2.5">
                            <span className="font-semibold text-slate-800 block">{rev.adjustmentType}</span>
                            <span className="text-[10px] text-slate-500 line-clamp-1">{rev.reason}</span>
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-500">
                            {rev.previousBasicSalary !== null ? fmt(rev.previousBasicSalary) : "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right font-black text-slate-900">
                            {fmt(rev.newBasicSalary)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-bold text-emerald-700">
                            {rev.difference !== null
                              ? `${rev.difference >= 0 ? "+" : ""}${rev.difference.toLocaleString()} ETB${
                                  rev.percentageChange !== null ? ` (${rev.percentageChange >= 0 ? "+" : ""}${rev.percentageChange}%)` : ""
                                }`
                              : "—"}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="font-semibold text-slate-700 block">{rev.approvedBy}</span>
                            <span className="text-[10px] text-slate-400">{rev.approvalDate}</span>
                          </td>
                          <td className="px-4 py-2.5 text-center">
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                rev.status === "Applied"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-sky-100 text-sky-800"
                              }`}
                            >
                              {rev.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">
                Processed Monthly Payroll History
              </h3>
              <div className="border rounded-lg overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[10px] font-black uppercase text-slate-500">
                      <th className="px-4 py-2.5">Payroll Period</th>
                      <th className="px-4 py-2.5 text-right">Basic Salary</th>
                      <th className="px-4 py-2.5 text-right">Gross Salary</th>
                      <th className="px-4 py-2.5 text-right">Total Deductions</th>
                      <th className="px-4 py-2.5 text-right">Net Pay</th>
                      <th className="px-4 py-2.5 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {myPayrollRecords.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="text-center py-8 text-slate-400">
                          No historical payroll runs found.
                        </td>
                      </tr>
                    ) : (
                      myPayrollRecords.map((rec) => (
                        <tr key={rec.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-bold text-slate-800">{rec.payrollPeriodName}</td>
                          <td className="px-4 py-2.5 text-right">{fmt(rec.basicSalary)}</td>
                          <td className="px-4 py-2.5 text-right font-semibold">{fmt(rec.grossSalary)}</td>
                          <td className="px-4 py-2.5 text-right text-rose-600">{fmt(rec.totalDeductions)}</td>
                          <td className="px-4 py-2.5 text-right font-black text-emerald-700">{fmt(rec.netSalary)}</td>
                          <td className="px-4 py-2.5 text-center font-bold">{rec.status}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. Tax and Deductions */}
      {activeSubTab === "tax_deductions" && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 shadow-2xs">
          <h2 className="text-sm font-extrabold text-slate-800">Tax and Statutory Deductions</h2>
          {latestPayroll ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div className="p-4 rounded-xl bg-slate-50 border">
                <span className="text-[10px] font-bold uppercase text-slate-400">Taxable Earnings</span>
                <p className="text-base font-black text-slate-800 mt-1">{fmt(latestPayroll.taxableEarnings)}</p>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 border">
                <span className="text-[10px] font-bold uppercase text-slate-400">Income Tax (PAYE)</span>
                <p className="text-base font-black text-rose-700 mt-1">{fmt(latestPayroll.incomeTax)}</p>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 border">
                <span className="text-[10px] font-bold uppercase text-slate-400">
                  Employee Pension ({Math.round(taxConfig.employeePensionRate * 100)}%)
                </span>
                <p className="text-base font-black text-rose-700 mt-1">{fmt(latestPayroll.employeePension)}</p>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 border">
                <span className="text-[10px] font-bold uppercase text-slate-400">
                  Employer Pension ({Math.round(taxConfig.employerPensionRate * 100)}%)
                </span>
                <p className="text-base font-black text-emerald-700 mt-1">{fmt(latestPayroll.employerPension)}</p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400">No processed payroll tax data available yet.</p>
          )}
        </div>
      )}

      {/* 4. Download Payslip */}
      {activeSubTab === "download_payslip" && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-2xs">
          <h2 className="text-sm font-extrabold text-slate-800">Download Official Payslip &amp; Approved Salary Record</h2>

          {hasApprovedRecordToShow && (
            <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs">
                <p className="font-extrabold text-emerald-900">
                  Approved Official Salary Record — Basic Salary: {fmt(approvedBasicSalary)}
                </p>
                <p className="text-[11px] text-emerald-700">
                  Effective Date: {latestAppliedAdjustment?.effectiveDate || myStructure?.effectiveDate || "-"} • Ref:{" "}
                  {latestAppliedAdjustment?.requestRefNo || "Current Structure"}
                </p>
              </div>
              {canExport && (
                <div className="flex items-center gap-2">
                  <ReportPrintButton
                    printData={() => {
                      onLogPayslipAccess?.(
                        "Print Payslip",
                        latestAppliedAdjustment?.id || myStructure?.id || myEmployee.employeeId,
                        latestAppliedAdjustment?.requestRefNo || "Approved Salary Record"
                      );
                      return buildApprovedSalaryPayload();
                    }}
                    companyConfig={companyConfig}
                    orientation="portrait"
                    label="Print"
                  />
                  <ReportPDFExportButton
                    reportData={() => {
                      onLogPayslipAccess?.(
                        "Download Payslip",
                        latestAppliedAdjustment?.id || myStructure?.id || myEmployee.employeeId,
                        latestAppliedAdjustment?.requestRefNo || "Approved Salary Record"
                      );
                      return buildApprovedSalaryPayload();
                    }}
                    companyConfig={companyConfig}
                    orientation="portrait"
                    label="Download PDF"
                  />
                </div>
              )}
            </div>
          )}

          {myPayslips.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No monthly payroll payslips available for download yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {myPayslips.map((ps) => (
                <div key={ps.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs">
                    <p className="font-bold text-slate-800">
                      {ps.payrollPeriodName} — Net: {fmt(ps.netSalary)}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Ref: {ps.payslipRefNo} • Payment Date: {ps.paymentDate}
                    </p>
                  </div>
                  {canExport && (
                    <div className="flex items-center gap-2">
                      <ReportPrintButton
                        printData={() => {
                          onLogPayslipAccess?.("Print Payslip", ps.id, ps.payslipRefNo || ps.payrollPeriodName);
                          return buildPayslipPayload(ps);
                        }}
                        companyConfig={companyConfig}
                        orientation="portrait"
                        label="Print"
                      />
                      <ReportPDFExportButton
                        reportData={() => {
                          onLogPayslipAccess?.("Download Payslip", ps.id, ps.payslipRefNo || ps.payrollPeriodName);
                          return buildPayslipPayload(ps);
                        }}
                        companyConfig={companyConfig}
                        orientation="portrait"
                        label="Download PDF"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
