import React, { useState, useMemo } from 'react';
import {
  Plus,
  Edit2,
  Trash2,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  AppUser,
  Company,
  OvertimeRule,
  OvertimeRuleType,
  SpecialCalendarDayRule,
  SpecialWeekDayRule,
} from '../../types/timeclock';
import {
  assignOvertimeRuleToUsers,
  deleteOvertimeRule,
  getOvertimeRules,
  saveOvertimeRule,
} from '../../services/dataStore';

interface OvertimeRulesSectionProps {
  company: Company;
  users: AppUser[];
  onRefresh: () => void;
}

const inputClass =
  'w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 transition-colors';

const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function createDefaultWeekDays(): SpecialWeekDayRule[] {
  return [0, 1, 2, 3, 4, 5, 6].map(d => ({
    dayOfWeek: d,
    enabled: false,
    thresholdHours: 0,
    rateMultiplier: 1.5,
  }));
}

export default function OvertimeRulesSection({
  company,
  users,
  onRefresh,
}: OvertimeRulesSectionProps) {
  const [version, setVersion] = useState(0);
  const bump = () => {
    setVersion(v => v + 1);
    onRefresh();
  };

  const rules = useMemo(() => getOvertimeRules(company.id), [company.id, version]);
  const defaultRule = useMemo(
    () => rules.find(r => r.isDefault) || rules[0] || null,
    [rules]
  );

  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<OvertimeRule | null>(null);

  const [form, setForm] = useState<Omit<OvertimeRule, 'id' | 'companyId'>>({
    name: '',
    isDefault: false,
    type: 'Weekly',
    thresholdHours: 40,
    otRateMultiplier: 1.5,
    doubleTimeEnabled: true,
    doubleTimeAfterHours: 336,
    doubleTimeMultiplier: 2.0,
    dailyOvertimeEnabled: false,
    dailyOvertimeThreshold: 8,
    dailyOvertimeMultiplier: 1.5,
    specialWeekDays: createDefaultWeekDays(),
    specialCalendarDays: [],
    dailyOtAutoClockOut: false,
    weeklyOtAutoClockOut: false,
  });

  const [newCalDate, setNewCalDate] = useState('');
  const [newCalName, setNewCalName] = useState('');
  const [newCalThreshold, setNewCalThreshold] = useState('0');
  const [newCalMultiplier, setNewCalMultiplier] = useState('2.00');

  const openNewRuleModal = () => {
    setEditingRule(null);
    setForm({
      name: '',
      isDefault: false,
      type: 'Weekly',
      thresholdHours: 40,
      otRateMultiplier: 1.5,
      doubleTimeEnabled: true,
      doubleTimeAfterHours: 336,
      doubleTimeMultiplier: 2.0,
      dailyOvertimeEnabled: false,
      dailyOvertimeThreshold: 8,
      dailyOvertimeMultiplier: 1.5,
      specialWeekDays: createDefaultWeekDays(),
      specialCalendarDays: [],
      dailyOtAutoClockOut: false,
      weeklyOtAutoClockOut: false,
    });
    setModalOpen(true);
  };

  const openEditRuleModal = (rule: OvertimeRule) => {
    setEditingRule(rule);
    const mergedWeekDays = [0, 1, 2, 3, 4, 5, 6].map(d => {
      const existing = (rule.specialWeekDays || []).find(x => x.dayOfWeek === d);
      return (
        existing || {
          dayOfWeek: d,
          enabled: false,
          thresholdHours: 0,
          rateMultiplier: 1.5,
        }
      );
    });
    const { id: _id, companyId: _cid, ...rest } = rule;
    void _id;
    void _cid;
    setForm({
      ...rest,
      specialWeekDays: mergedWeekDays,
      specialCalendarDays: [...(rule.specialCalendarDays || [])],
    });
    setModalOpen(true);
  };

  const handleSaveRule = (e: React.FormEvent) => {
    e.preventDefault();
    const res = saveOvertimeRule(company.id, form, editingRule?.id);
    if ('error' in res) {
      setBanner({ type: 'err', text: res.error });
      return;
    }
    setModalOpen(false);
    setBanner({
      type: 'ok',
      text: editingRule
        ? `Saved overtime rule "${res.rule.name}". Unlocked records recomputed automatically.`
        : `Created overtime rule "${res.rule.name}".`,
    });
    bump();
  };

  const handleDeleteRule = (rule: OvertimeRule) => {
    const res = deleteOvertimeRule(company.id, rule.id);
    if ('error' in res) {
      setBanner({ type: 'err', text: res.error });
      return;
    }
    setBanner({ type: 'ok', text: `Deleted overtime rule "${rule.name}".` });
    bump();
  };

  const addSpecialCalendarDay = () => {
    if (!newCalDate) return;
    const item: SpecialCalendarDayRule = {
      id: `scd_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      date: newCalDate,
      name: newCalName.trim() || 'Special Day',
      thresholdHours: Math.max(0, Number(newCalThreshold) || 0),
      rateMultiplier: Math.max(1, Number(newCalMultiplier) || 1.5),
    };
    setForm(f => ({
      ...f,
      specialCalendarDays: [...f.specialCalendarDays.filter(x => x.date !== newCalDate), item],
    }));
    setNewCalDate('');
    setNewCalName('');
    setNewCalThreshold('0');
    setNewCalMultiplier('2.00');
  };

  const activeUsers = useMemo(
    () => users.filter(u => !u.archived),
    [users]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-bold text-slate-900 dark:text-white">
            Overtime Rule Engine (Admin Only)
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Special Calendar &amp; Week Days apply before Daily and Weekly/Bi-weekly rules. Changing a rule recomputes unlocked records while preserving Fully Approved and Edit-Locked totals.
          </p>
        </div>
        <button
          type="button"
          onClick={openNewRuleModal}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          New Overtime Rule
        </button>
      </div>

      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-xs ${
            banner.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Overtime Rules Table */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                <th className="py-2.5 px-3 font-semibold text-slate-600 dark:text-slate-300">
                  Rule Name
                </th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 dark:text-slate-300">
                  Type &amp; Threshold
                </th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 dark:text-slate-300">
                  Daily OT
                </th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 dark:text-slate-300">
                  Double Time
                </th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 dark:text-slate-300">
                  Special Days
                </th>
                <th className="py-2.5 px-3 font-semibold text-slate-600 dark:text-slate-300">
                  OT Auto Clock-Out
                </th>
                <th className="py-2.5 px-3 font-semibold text-right text-slate-600 dark:text-slate-300">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rules.map(r => {
                const enabledWeekDays = (r.specialWeekDays || []).filter(w => w.enabled);
                const calDays = r.specialCalendarDays || [];
                return (
                  <tr key={r.id}>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                      {r.name}{' '}
                      {r.isDefault && (
                        <span className="ml-1 text-[10px] uppercase tracking-wider text-indigo-600 dark:text-indigo-400 font-bold">
                          (Default)
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-slate-700 dark:text-slate-200">
                      {r.type === 'Day Only'
                        ? 'Day Only'
                        : `${r.type} > ${r.thresholdHours}h @ ${r.otRateMultiplier.toFixed(2)}×`}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-slate-700 dark:text-slate-200">
                      {r.dailyOvertimeEnabled || r.type === 'Day Only'
                        ? `> ${r.dailyOvertimeThreshold}h @ ${(r.dailyOvertimeMultiplier ?? r.otRateMultiplier).toFixed(2)}×`
                        : 'Off'}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-slate-700 dark:text-slate-200">
                      {r.doubleTimeEnabled
                        ? `> ${r.doubleTimeAfterHours}h @ ${r.doubleTimeMultiplier.toFixed(2)}×`
                        : 'Off'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                      {enabledWeekDays.length === 0 && calDays.length === 0
                        ? 'None'
                        : `${enabledWeekDays.length} wkday(s), ${calDays.length} date(s)`}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                      {[
                        r.dailyOtAutoClockOut ? 'Daily' : '',
                        r.weeklyOtAutoClockOut ? 'Weekly' : '',
                      ]
                        .filter(Boolean)
                        .join(' + ') || 'Off'}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditRuleModal(r)}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                          title="Edit Overtime Rule"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        {rules.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteRule(r)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600"
                            title="Delete Overtime Rule"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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
      </div>

      {/* Overtime Rule Users (Part C2) */}
      <div className="space-y-2.5">
        <div>
          <h5 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
            Overtime Rule Users Assignment
          </h5>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Assign one overtime rule per user (unassigned users inherit the company default:{' '}
            <strong>{defaultRule?.name || 'Standard Weekly 40h'}</strong>), or toggle Overtime off per user.
          </p>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                  <th className="py-2 px-3 font-semibold text-slate-600 dark:text-slate-300">
                    Employee
                  </th>
                  <th className="py-2 px-3 font-semibold text-slate-600 dark:text-slate-300">
                    Rate Type
                  </th>
                  <th className="py-2 px-3 font-semibold text-slate-600 dark:text-slate-300">
                    Overtime Rule Toggle
                  </th>
                  <th className="py-2 px-3 font-semibold text-slate-600 dark:text-slate-300">
                    Assigned Overtime Rule
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {activeUsers.map(u => {
                  const enabled = u.overtimeRuleEnabled !== false;
                  return (
                    <tr key={u.id}>
                      <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">
                        {u.fullName}{' '}
                        <span className="text-slate-400 text-[11px]">({u.username})</span>
                      </td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                        {u.rateType}
                      </td>
                      <td className="py-2 px-3">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={e => {
                              assignOvertimeRuleToUsers(
                                company.id,
                                [u.id],
                                u.overtimeRuleId || '',
                                e.target.checked
                              );
                              bump();
                            }}
                            className="rounded border-slate-300 text-indigo-600"
                          />
                          <span className="text-slate-700 dark:text-slate-200">
                            {enabled ? 'ON' : 'OFF (No OT)'}
                          </span>
                        </label>
                      </td>
                      <td className="py-2 px-3">
                        <select
                          disabled={!enabled}
                          value={u.overtimeRuleId || ''}
                          onChange={e => {
                            assignOvertimeRuleToUsers(
                              company.id,
                              [u.id],
                              e.target.value,
                              enabled
                            );
                            bump();
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 disabled:opacity-50"
                        >
                          <option value="">
                            Company Default ({defaultRule?.name || 'Standard Weekly 40h'})
                          </option>
                          {rules.map(r => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Create / Edit Overtime Rule Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-3xl w-full p-6 shadow-xl my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3 mb-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingRule ? `Edit Overtime Rule — ${editingRule.name}` : 'New Overtime Rule'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRule} className="space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Rule Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Drivers Weekly + Holiday"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Rule Type
                  </label>
                  <select
                    value={form.type}
                    onChange={e =>
                      setForm(f => ({
                        ...f,
                        type: e.target.value as OvertimeRuleType,
                        dailyOvertimeEnabled:
                          e.target.value === 'Day Only' ? true : f.dailyOvertimeEnabled,
                      }))
                    }
                    className={inputClass}
                  >
                    <option value="Weekly">Weekly</option>
                    <option value="Bi-weekly">Bi-weekly</option>
                    <option value="Day Only">Day Only</option>
                  </select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={form.isDefault}
                      onChange={e => setForm(f => ({ ...f, isDefault: e.target.checked }))}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>Company Default</span>
                  </label>
                </div>
              </div>

              {/* Weekly/Bi-weekly + Double Time */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Threshold Hours
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min="0"
                    disabled={form.type === 'Day Only'}
                    value={form.thresholdHours}
                    onChange={e =>
                      setForm(f => ({ ...f, thresholdHours: Number(e.target.value) || 0 }))
                    }
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    OT Rate Multiplier (×)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min="1"
                    value={form.otRateMultiplier}
                    onChange={e =>
                      setForm(f => ({ ...f, otRateMultiplier: Number(e.target.value) || 1.5 }))
                    }
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="flex items-center justify-between font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    <span>Double Time After (hrs)</span>
                    <input
                      type="checkbox"
                      checked={form.doubleTimeEnabled}
                      onChange={e =>
                        setForm(f => ({ ...f, doubleTimeEnabled: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-indigo-600"
                    />
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    disabled={!form.doubleTimeEnabled}
                    value={form.doubleTimeAfterHours}
                    onChange={e =>
                      setForm(f => ({
                        ...f,
                        doubleTimeAfterHours: Number(e.target.value) || 336,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Double Time Rate (×)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min="1"
                    disabled={!form.doubleTimeEnabled}
                    value={form.doubleTimeMultiplier}
                    onChange={e =>
                      setForm(f => ({
                        ...f,
                        doubleTimeMultiplier: Number(e.target.value) || 2.0,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
              </div>

              {/* Daily Overtime + Auto Clock Out */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <label className="flex items-center justify-between font-bold text-slate-900 dark:text-white cursor-pointer">
                    <span>Daily Overtime</span>
                    <input
                      type="checkbox"
                      checked={form.dailyOvertimeEnabled || form.type === 'Day Only'}
                      disabled={form.type === 'Day Only'}
                      onChange={e =>
                        setForm(f => ({ ...f, dailyOvertimeEnabled: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-indigo-600"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
                        Daily Threshold (hrs)
                      </label>
                      <input
                        type="number"
                        step="0.25"
                        min="0"
                        disabled={!form.dailyOvertimeEnabled && form.type !== 'Day Only'}
                        value={form.dailyOvertimeThreshold}
                        onChange={e =>
                          setForm(f => ({
                            ...f,
                            dailyOvertimeThreshold: Number(e.target.value) || 8,
                          }))
                        }
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
                        Daily OT Rate (×)
                      </label>
                      <input
                        type="number"
                        step="0.05"
                        min="1"
                        disabled={!form.dailyOvertimeEnabled && form.type !== 'Day Only'}
                        value={form.dailyOvertimeMultiplier}
                        onChange={e =>
                          setForm(f => ({
                            ...f,
                            dailyOvertimeMultiplier: Number(e.target.value) || 1.5,
                          }))
                        }
                        className={inputClass}
                      />
                    </div>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="font-bold text-slate-900 dark:text-white">
                    Overtime Auto Clock-Out
                  </div>
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.dailyOtAutoClockOut}
                      onChange={e =>
                        setForm(f => ({ ...f, dailyOtAutoClockOut: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>Daily OT Auto Clock Out (cap punch at daily threshold)</span>
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.weeklyOtAutoClockOut}
                      onChange={e =>
                        setForm(f => ({ ...f, weeklyOtAutoClockOut: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>Weekly OT Auto Clock Out (cap punch at weekly threshold)</span>
                  </label>
                </div>
              </div>

              {/* Special Week Days */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="font-bold text-slate-900 dark:text-white">
                  Special Week Days (applies before weekly threshold)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {form.specialWeekDays.map((sw, idx) => (
                    <div
                      key={sw.dayOfWeek}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40"
                    >
                      <label className="inline-flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200 min-w-[95px]">
                        <input
                          type="checkbox"
                          checked={sw.enabled}
                          onChange={e => {
                            const copy = [...form.specialWeekDays];
                            copy[idx] = { ...sw, enabled: e.target.checked };
                            setForm(f => ({ ...f, specialWeekDays: copy }));
                          }}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>{DAY_LABELS[sw.dayOfWeek]}</span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-slate-400">After</span>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          disabled={!sw.enabled}
                          value={sw.thresholdHours}
                          onChange={e => {
                            const copy = [...form.specialWeekDays];
                            copy[idx] = { ...sw, thresholdHours: Number(e.target.value) || 0 };
                            setForm(f => ({ ...f, specialWeekDays: copy }));
                          }}
                          className="w-14 px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                        />
                        <span className="text-[10px] text-slate-400">h @</span>
                        <input
                          type="number"
                          step="0.05"
                          min="1"
                          disabled={!sw.enabled}
                          value={sw.rateMultiplier}
                          onChange={e => {
                            const copy = [...form.specialWeekDays];
                            copy[idx] = { ...sw, rateMultiplier: Number(e.target.value) || 1.5 };
                            setForm(f => ({ ...f, specialWeekDays: copy }));
                          }}
                          className="w-16 px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                        />
                        <span className="text-[10px] text-slate-400">×</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Special Calendar Days */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="font-bold text-slate-900 dark:text-white">
                  Special Calendar Days (Holidays / Named Dates — applies first)
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Date</label>
                    <input
                      type="date"
                      value={newCalDate}
                      onChange={e => setNewCalDate(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] text-slate-500 mb-1">Label</label>
                    <input
                      type="text"
                      value={newCalName}
                      onChange={e => setNewCalName(e.target.value)}
                      placeholder="e.g. Thanksgiving"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">
                      After Hrs / Rate (×)
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={newCalThreshold}
                        onChange={e => setNewCalThreshold(e.target.value)}
                        className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        title="Threshold hours (0 = all hours)"
                      />
                      <input
                        type="number"
                        step="0.05"
                        min="1"
                        value={newCalMultiplier}
                        onChange={e => setNewCalMultiplier(e.target.value)}
                        className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        title="Rate multiplier (e.g. 2.0 = Double Time)"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={addSpecialCalendarDay}
                    className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold"
                  >
                    + Add Date
                  </button>
                </div>

                {form.specialCalendarDays.length > 0 && (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {form.specialCalendarDays.map(sc => (
                      <div
                        key={sc.id}
                        className="flex items-center justify-between px-3 py-2 text-xs"
                      >
                        <div>
                          <strong className="tabular-nums text-slate-900 dark:text-white">
                            {sc.date}
                          </strong>{' '}
                          — {sc.name} (after {sc.thresholdHours}h @{' '}
                          <strong className="tabular-nums">
                            {sc.rateMultiplier.toFixed(2)}×
                          </strong>
                          )
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setForm(f => ({
                              ...f,
                              specialCalendarDays: f.specialCalendarDays.filter(
                                x => x.id !== sc.id
                              ),
                            }))
                          }
                          className="text-rose-600 hover:underline"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                >
                  Save Overtime Rule
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
