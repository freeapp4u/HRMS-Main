import React, { useState, useMemo, useEffect } from "react";
import {
  User,
  Employee,
  Department,
  LeaveRecord,
  LeaveEntitlement,
  EmployeeLeaveBalance,
  LeaveCarryOverRecord,
  LeaveBalanceAdjustment,
  PublicHoliday,
  CompanyConfig,
  ModulePermission,
} from "../../types";
import {
  CalendarDays,
  History,
  Wallet,
  Lock,
  AlertCircle,
  ExternalLink,
  Clock,
  ShieldCheck,
  Filter,
} from "lucide-react";
import { resolveOwnEmployeeRecord, UNAUTHORIZED_EMPLOYEE_RECORD_MSG } from "../../utils/rbacUtils";
import { calculateEmployeeLeaveBalance, inferLeaveYear } from "../../utils/leaveUtils";

interface MyLeaveViewProps {
  currentUser: User | null;
  employees: Employee[];
  departments?: Department[];
  leaves: LeaveRecord[];
  leaveEntitlements?: LeaveEntitlement[];
  leaveBalances?: EmployeeLeaveBalance[];
  leaveCarryOvers?: LeaveCarryOverRecord[];
  leaveAdjustments?: LeaveBalanceAdjustment[];
  holidays?: PublicHoliday[];
  companyConfig: CompanyConfig;
  permissions?: ModulePermission;
  initialSubTab?: string;
  requestedEmployeeId?: string | null;
  cloudHydrating?: boolean;
  syncError?: string | null;
  onSubTabChange?: (subTab: string) => void;
}

const SUBTABS = [
  { id: "balances", label: "My Leave Balance", icon: Wallet },
  { id: "history", label: "My Leave History", icon: History },
];

export default function MyLeaveView({
  currentUser,
  employees,
  departments = [],
  leaves,
  leaveEntitlements = [],
  leaveCarryOvers = [],
  leaveAdjustments = [],
  companyConfig,
  permissions,
  initialSubTab,
  requestedEmployeeId,
  cloudHydrating = false,
  syncError = null,
  onSubTabChange,
}: MyLeaveViewProps) {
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
    return visibleTabs[0]?.id || "balances";
  });

  useEffect(() => {
    if (initialSubTab && visibleTabs.some((t) => t.id === initialSubTab)) {
      setActiveSubTab(initialSubTab);
    } else if (!visibleTabs.some((t) => t.id === activeSubTab) && visibleTabs[0]) {
      setActiveSubTab(visibleTabs[0].id);
    }
  }, [initialSubTab, permissions]);

  const changeSubTab = (subTab: string) => {
    setActiveSubTab(subTab);
    if (onSubTabChange) {
      onSubTabChange(subTab);
    }
  };

  const leaveTypesConfig = useMemo(() => {
    if (companyConfig.leaveTypesConfig && companyConfig.leaveTypesConfig.length > 0) {
      return companyConfig.leaveTypesConfig.filter((t) => t.status === "Active");
    }
    return Object.entries(companyConfig.leaveAllocations || { "Annual Leave": 20, "Sick Leave": 12 }).map(([name, val], idx) => ({
      id: `LT_${idx}`,
      name,
      code: name.substring(0, 3).toUpperCase(),
      description: `${name}`,
      annualEntitlement: val,
      isPaid: true,
      accrualRule: "Annual" as const,
      carryForwardEligible: name.toLowerCase().includes("annual"),
      maxCarryForwardDays: name.toLowerCase().includes("annual") ? 10 : 0,
      expirationPeriodMonths: 12,
      requiresSupportingDocument: false,
      status: "Active" as const,
    }));
  }, [companyConfig]);

  const activeLeaveYear = companyConfig.leaveYearConfig?.yearName || String(new Date().getFullYear());
  const [selectedLeaveYear, setSelectedLeaveYear] = useState<string>(activeLeaveYear);
  const [historyTypeFilter, setHistoryTypeFilter] = useState<string>("");
  const [historyYearFilter, setHistoryYearFilter] = useState<string>("");

  const myLeaves = useMemo(() => {
    if (!myEmployee) return [];
    return leaves
      .filter((l) => !l.isDeleted && l.employeeId === myEmployee.employeeId)
      .sort((a, b) => (b.startDate || b.createdDate).localeCompare(a.startDate || a.createdDate));
  }, [leaves, myEmployee]);

  const availableYears = useMemo(() => {
    const yearSet = new Set<string>([activeLeaveYear]);
    myLeaves.forEach((l) => yearSet.add(inferLeaveYear(l)));
    leaveEntitlements
      .filter((e) => !myEmployee || e.employeeId === myEmployee.employeeId)
      .forEach((e) => {
        if (e.leaveYear) yearSet.add(e.leaveYear);
      });
    leaveCarryOvers
      .filter((c) => !myEmployee || c.employeeId === myEmployee.employeeId)
      .forEach((c) => {
        if (c.destinationLeaveYear) yearSet.add(c.destinationLeaveYear);
      });
    leaveAdjustments
      .filter((a) => !myEmployee || a.employeeId === myEmployee.employeeId)
      .forEach((a) => {
        if (a.leaveYear) yearSet.add(a.leaveYear);
      });
    return Array.from(yearSet).sort((a, b) => b.localeCompare(a));
  }, [activeLeaveYear, myLeaves, leaveEntitlements, leaveCarryOvers, leaveAdjustments, myEmployee]);

  const myDeptName = useMemo(() => {
    if (!myEmployee) return "-";
    return departments.find((d) => d.id === myEmployee.departmentId)?.name || myEmployee.departmentId || "-";
  }, [departments, myEmployee]);

  const myBalances = useMemo(() => {
    if (!myEmployee) return [];
    return leaveTypesConfig.map((lt) =>
      calculateEmployeeLeaveBalance(myEmployee.employeeId, lt, selectedLeaveYear, myLeaves, 0, 0, {
        employee: myEmployee,
        departmentName: myDeptName,
        leaveEntitlements,
        leaveCarryOvers,
        leaveAdjustments,
      })
    );
  }, [leaveTypesConfig, myEmployee, myDeptName, selectedLeaveYear, myLeaves, leaveEntitlements, leaveCarryOvers, leaveAdjustments]);

  const myCarryOvers = useMemo(() => {
    if (!myEmployee) return [];
    return leaveCarryOvers
      .filter(
        (c) =>
          c.employeeId === myEmployee.employeeId &&
          c.status !== "Cancelled" &&
          c.destinationLeaveYear === selectedLeaveYear
      )
      .map((c) => {
        const matchedBal = myBalances.find(
          (b) => b.leaveTypeId === c.leaveTypeId || b.leaveTypeName.toLowerCase() === c.leaveTypeName.toLowerCase()
        );
        return {
          ...c,
          carryOverRemainingBalance:
            matchedBal?.carryOverRemaining ?? Math.max(0, c.carryOverAmount - (matchedBal?.leaveUtilized || 0)),
        };
      });
  }, [myEmployee, leaveCarryOvers, selectedLeaveYear, myBalances]);

  const filteredMyLeaves = useMemo(() => {
    return myLeaves.filter((l) => {
      if (historyTypeFilter && l.leaveType !== historyTypeFilter) return false;
      if (historyYearFilter && inferLeaveYear(l) !== historyYearFilter) return false;
      return true;
    });
  }, [myLeaves, historyTypeFilter, historyYearFilter]);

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
          <h2 className="text-sm font-bold text-slate-800">Leave Self-Service Unavailable</h2>
          <p className="text-xs text-slate-500">Your account is not linked to an active Employee Master record.</p>
        </div>
      </div>
    );
  }

  const totalRemainingAll = myBalances.reduce((s, b) => s + b.remainingBalance, 0);
  const totalTakenAll = myBalances.reduce((s, b) => s + b.leaveUtilized, 0);
  const totalCarryAll = myBalances.reduce((s, b) => s + b.carriedForwardBalance, 0);

  return (
    <div className="space-y-6">
      {syncError && (
        <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-xl px-4 py-3 text-xs font-semibold flex items-start gap-2">
          <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{syncError}</span>
        </div>
      )}
      {cloudHydrating && (
        <div className="bg-sky-50 border border-sky-200 text-sky-900 rounded-xl px-4 py-2 text-xs font-semibold">
          Loading your leave balances and history from Cloud Firestore...
        </div>
      )}

      {/* Header & Read-Only ESS Notice */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-2xs">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-lg font-extrabold text-slate-800">My Leave</h1>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 flex items-center gap-1">
              <ShieldCheck className="h-3 w-3 text-[#002B5B]" />
              <span>HR-Managed Leave Ledger</span>
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            View your live leave entitlements, carry-over balances, adjustments, and HR-recorded leave history ({myEmployee.employeeId} • {myDeptName}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-slate-100 p-1 rounded-lg border border-slate-200">
            {visibleTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeSubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => changeSubTab(tab.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                    isActive
                      ? "bg-[#002B5B] text-white shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Remaining Leave ({selectedLeaveYear})</span>
            <span className="text-xl font-black text-emerald-700">{totalRemainingAll} days</span>
          </div>
          <CalendarDays className="h-6 w-6 text-emerald-600" />
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Approved Carry-Over ({selectedLeaveYear})</span>
            <span className="text-xl font-black text-indigo-700">{totalCarryAll} days</span>
          </div>
          <Wallet className="h-6 w-6 text-indigo-600" />
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Leave Taken ({selectedLeaveYear})</span>
            <span className="text-xl font-black text-slate-800">{totalTakenAll} days</span>
          </div>
          <Clock className="h-6 w-6 text-slate-600" />
        </div>
      </div>

      {/* TAB 1: MY LEAVE BALANCE */}
      {activeSubTab === "balances" && (
        <div className="space-y-6">
          {/* Leave Summary by Leave Type */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-slate-800">My Leave Balance Summary</h2>
                <p className="text-[11px] text-slate-500">Live balances synchronized with Ethiopian Reinsurance HR Leave Records</p>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs font-bold text-slate-600">Leave Year:</label>
                <select
                  value={selectedLeaveYear}
                  onChange={(e) => setSelectedLeaveYear(e.target.value)}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-bold bg-white"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="border rounded-lg overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-black uppercase text-slate-500">
                    <th className="px-4 py-3">Leave Type</th>
                    <th className="px-4 py-3 text-center">Entitlement</th>
                    <th className="px-4 py-3 text-center">Carry-Over</th>
                    <th className="px-4 py-3 text-center">Leave Taken</th>
                    <th className="px-4 py-3 text-center bg-slate-100 text-slate-800">Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {myBalances.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold text-slate-800">{b.leaveTypeName}</td>
                      <td className="px-4 py-3 text-center font-semibold text-slate-700">{b.annualEntitlement} d</td>
                      <td className="px-4 py-3 text-center font-bold text-indigo-700">{b.carriedForwardBalance} d</td>
                      <td className="px-4 py-3 text-center font-bold text-rose-600">{b.leaveUtilized} d</td>
                      <td className="px-4 py-3 text-center font-black text-emerald-700 bg-slate-50/70">
                        {b.remainingBalance} d
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Full 13-Column Unified Leave Balance Breakdown */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-2xs">
            <div>
              <h2 className="text-sm font-extrabold text-slate-800">Detailed Leave Balance Breakdown ({selectedLeaveYear})</h2>
              <p className="text-[11px] text-slate-500">
                Total Available = Opening Balance + Annual Leave Entitlement + Carry-Over + Additional Credits; Remaining = Total Available - Leave Taken - Adjustments
              </p>
            </div>
            <div className="border rounded-lg overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-black uppercase text-slate-500 whitespace-nowrap">
                    <th className="px-3 py-2.5">Employee ID</th>
                    <th className="px-3 py-2.5">Employee Name</th>
                    <th className="px-3 py-2.5">Department</th>
                    <th className="px-3 py-2.5">Leave Type</th>
                    <th className="px-3 py-2.5 text-center">Leave Year</th>
                    <th className="px-3 py-2.5 text-center">Opening Balance</th>
                    <th className="px-3 py-2.5 text-center">Annual Entitlement</th>
                    <th className="px-3 py-2.5 text-center">Carry-Over Balance</th>
                    <th className="px-3 py-2.5 text-center">Additional Credits</th>
                    <th className="px-3 py-2.5 text-center">Total Available</th>
                    <th className="px-3 py-2.5 text-center">Leave Taken</th>
                    <th className="px-3 py-2.5 text-center">Adjustments</th>
                    <th className="px-3 py-2.5 text-center bg-slate-100 text-slate-800">Remaining Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 whitespace-nowrap">
                  {myBalances.map((b) => (
                    <tr key={`det_${b.id}`} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono font-bold text-[#002B5B]">{b.employeeId}</td>
                      <td className="px-3 py-2.5 font-semibold text-slate-800">{myEmployee.fullName}</td>
                      <td className="px-3 py-2.5 text-slate-600">{myDeptName}</td>
                      <td className="px-3 py-2.5 font-bold text-sky-700">{b.leaveTypeName}</td>
                      <td className="px-3 py-2.5 text-center font-semibold">{b.leaveYear}</td>
                      <td className="px-3 py-2.5 text-center">{b.openingBalance} d</td>
                      <td className="px-3 py-2.5 text-center">{b.annualEntitlement} d</td>
                      <td className="px-3 py-2.5 text-center font-bold text-indigo-700">{b.carriedForwardBalance} d</td>
                      <td className="px-3 py-2.5 text-center text-emerald-700 font-semibold">{b.additionalCredits || 0} d</td>
                      <td className="px-3 py-2.5 text-center font-extrabold text-slate-800">
                        {b.totalAvailableLeave ?? (b.openingBalance + b.annualEntitlement + b.carriedForwardBalance + (b.additionalCredits || 0))} d
                      </td>
                      <td className="px-3 py-2.5 text-center font-bold text-rose-600">{b.leaveUtilized} d</td>
                      <td className="px-3 py-2.5 text-center text-amber-700 font-semibold">{b.leaveAdjustments || 0} d</td>
                      <td className="px-3 py-2.5 text-center font-black text-emerald-700 bg-slate-50/70">{b.remainingBalance} d</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Carry-Over Visibility Section */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-2xs">
            <div>
              <h2 className="text-sm font-extrabold text-slate-800">Carry-Over Visibility ({selectedLeaveYear})</h2>
              <p className="text-[11px] text-slate-500">Approved unused leave carried forward from prior years and its policy expiration window</p>
            </div>
            <div className="border rounded-lg overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-[10px] font-black uppercase text-slate-500">
                    <th className="px-4 py-2.5">Leave Type</th>
                    <th className="px-4 py-2.5 text-center">Previous Leave Year</th>
                    <th className="px-4 py-2.5 text-center">Carry-Over Days</th>
                    <th className="px-4 py-2.5 text-center">Current Leave Year</th>
                    <th className="px-4 py-2.5 text-center">Carry-Over Expiry Date</th>
                    <th className="px-4 py-2.5 text-center">Carry-Over Remaining Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {myCarryOvers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="text-center py-6 text-slate-400">
                        No approved carry-over leave recorded for {selectedLeaveYear}.
                      </td>
                    </tr>
                  ) : (
                    myCarryOvers.map((co) => (
                      <tr key={co.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-bold text-slate-800">{co.leaveTypeName}</td>
                        <td className="px-4 py-2.5 text-center font-semibold">{co.sourceLeaveYear}</td>
                        <td className="px-4 py-2.5 text-center font-bold text-indigo-700">{co.carryOverAmount} d</td>
                        <td className="px-4 py-2.5 text-center font-semibold">{co.destinationLeaveYear}</td>
                        <td className="px-4 py-2.5 text-center text-amber-800 font-semibold">{co.expirationDate || "No Expiry"}</td>
                        <td className="px-4 py-2.5 text-center font-black text-emerald-700">{co.carryOverRemainingBalance} d</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MY LEAVE HISTORY */}
      {activeSubTab === "history" && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-extrabold text-slate-800">My Leave History ({filteredMyLeaves.length})</h2>
              <p className="text-[11px] text-slate-500">Read-only register of HR-recorded leave transactions for your account</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Filter className="h-3.5 w-3.5 text-slate-400" />
              <select
                value={historyTypeFilter}
                onChange={(e) => setHistoryTypeFilter(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold bg-white"
              >
                <option value="">All Leave Types</option>
                {leaveTypesConfig.map((lt) => (
                  <option key={lt.id} value={lt.name}>{lt.name}</option>
                ))}
              </select>
              <select
                value={historyYearFilter}
                onChange={(e) => setHistoryYearFilter(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold bg-white"
              >
                <option value="">All Leave Years</option>
                {availableYears.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="border rounded-lg overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b text-[10px] font-black uppercase text-slate-500 whitespace-nowrap">
                  <th className="px-4 py-2.5">Leave Ref #</th>
                  <th className="px-4 py-2.5">Leave Type</th>
                  <th className="px-4 py-2.5">Start Date</th>
                  <th className="px-4 py-2.5">End Date</th>
                  <th className="px-4 py-2.5 text-center">Leave Days</th>
                  <th className="px-4 py-2.5 text-center">Leave Year</th>
                  <th className="px-4 py-2.5 text-center">Record Status</th>
                  <th className="px-4 py-2.5">HR Remarks / Reason</th>
                  <th className="px-4 py-2.5 text-center">Document</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMyLeaves.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="text-center py-8 text-slate-400">
                      No leave history records found for the selected filters.
                    </td>
                  </tr>
                ) : (
                  filteredMyLeaves.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono font-bold text-[#002B5B]">{l.leaveRefNo || l.id}</td>
                      <td className="px-4 py-2.5 font-bold text-slate-800">{l.leaveType}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{l.startDate}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{l.endDate}</td>
                      <td className="px-4 py-2.5 text-center font-bold">{l.daysCount} d</td>
                      <td className="px-4 py-2.5 text-center font-semibold">{inferLeaveYear(l)}</td>
                      <td className="px-4 py-2.5 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            l.status === "Active"
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : l.status === "Completed"
                              ? "bg-blue-50 text-blue-700 border border-blue-200"
                              : "bg-slate-100 text-slate-600 border border-slate-200"
                          }`}
                        >
                          {l.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        <span>{l.remarks || l.reason || "-"}</span>
                        {l.approvalReference && (
                          <span className="block text-[10px] text-slate-400 font-medium mt-0.5">
                            Ref: {l.approvalReference}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        {l.supportingDocumentUrl ? (
                          <a
                            href={l.supportingDocumentUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-sky-600 hover:text-sky-800 font-semibold"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span>View</span>
                          </a>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
