import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, StyleSheet, ScrollView, TouchableOpacity, Image, Modal, Switch, Pressable,
} from 'react-native';
import { Text, TextInput } from '../ui/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { getDateLocale } from '../lib/i18n';
import { FontFamily, FontSize, Spacing, Radius, ThemeColors, sectionLabel } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';
import {
  getLoadById, LoadDetail, addSingleLoadExpense, deleteSingleLoadExpense, updateLoad,
  updateStateMileageForLoad,
} from '../db/database';
import * as haptics from '../lib/haptics';
import { useAuth } from '../contexts/AuthContext';
import { pushLoads } from '../lib/sync/loadsSync';
import { getBolDisplayUri } from '../lib/storage';
import { maybeContributeLoadRate } from '../lib/rateReports';
import { startLoad, completeLoad } from '../lib/loadLifecycle';
import GridBackground from '../components/GridBackground';
import AccentRule from '../components/AccentRule';
import ShareLoadCard from '../components/ShareLoadCard';

// ── Constants ─────────────────────────────────────────────────────────────────

// Lifecycle order: Upcoming → In Progress → Completed. "Cancelled" is no longer
// offered (delete covers it) but legacy rows still display via STATUS_I18N.
const STATUSES = ['upcoming', 'in_progress', 'completed'] as const;
type LoadStatus = typeof STATUSES[number];

const LOAD_TYPES = [
  'dry_van', 'reefer', 'flatbed', 'step_deck', 'intermodal',
  'tanker', 'hazmat', 'rgn', 'power_only', 'auto_transport',
] as const;

// ── Helpers ───────────────────────────────────────────────────────────────────

// Maps DB status values to the camelCase keys under addLoad.statuses in i18n.
const STATUS_I18N: Record<string, string> = {
  completed:   'completed',
  upcoming:    'upcoming',
  in_progress: 'inProgress',
  cancelled:   'cancelled',
};

const statusColorMap = (c: ThemeColors): Record<string, string> => ({
  completed:   c.primary,
  upcoming:    c.secondary,
  in_progress: c.secondary,
  cancelled:   c.danger,
});

const verdictColorMap = (c: ThemeColors): Record<string, string> => ({
  green: c.primary,
  amber: c.secondary,
  red:   c.danger,
});

function fmt(iso: string): string {
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString(getDateLocale(), { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' });
}

function money(n: number): string {
  // Pre-round: RN/Hermes doesn't reliably apply toLocaleString's fraction-digit
  // options, so rounding the number is what actually caps the decimals.
  return Math.round(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
}

// ── Sub-components ────────────────────────────────────────────────────────────

function DetailRow({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  const { colors: Colors } = useTheme();
  const styles = useMemo(() => makeStyles(Colors), [Colors]);
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={[styles.detailValue, valueColor ? { color: valueColor } : undefined]}>
        {value}
      </Text>
    </View>
  );
}

function Divider() {
  const { colors: Colors } = useTheme();
  const styles = useMemo(() => makeStyles(Colors), [Colors]);
  return <View style={styles.rowDivider} />;
}

// ── Main Component ────────────────────────────────────────────────────────────

interface Props {
  loadId: string;
  onClose: () => void;
  /** Open directly in edit mode (used by the swipe-to-edit action). */
  startInEdit?: boolean;
}

// Quick-add expense categories (matches AddLoadScreen chips)
const EXPENSE_CATS = [
  { cat: 'scale',     labelKey: 'addLoad.expCat.scale',     defaultAmt: '11' },
  { cat: 'lumper',    labelKey: 'addLoad.expCat.lumper',     defaultAmt: '' },
  { cat: 'toll',      labelKey: 'addLoad.expCat.toll',       defaultAmt: '' },
  { cat: 'detention', labelKey: 'addLoad.expCat.detention',  defaultAmt: '' },
  { cat: 'other',     labelKey: 'addLoad.expCat.other',      defaultAmt: '' },
];

export default function LoadDetailScreen({ loadId, onClose, startInEdit = false }: Props) {
  const { t } = useTranslation();
  const { colors: Colors } = useTheme();
  const styles = useMemo(() => makeStyles(Colors), [Colors]);
  const STATUS_COLORS = useMemo(() => statusColorMap(Colors), [Colors]);
  const VERDICT_COLORS = useMemo(() => verdictColorMap(Colors), [Colors]);
  const { user } = useAuth();
  const [load,      setLoad]      = useState<LoadDetail | null>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [bolUri,    setBolUri]    = useState<string | null>(null);
  const [editingExp, setEditingExp] = useState(false);

  // Pending expense being typed in (null = no add row showing)
  const [pending, setPending] = useState<{ label: string; amount: string; category: string } | null>(null);

  // ── State-mileage correction (IFTA) ──
  // The per-state split is an auto-derived ESTIMATE the UI tells drivers to
  // verify, so it has to be correctable after the load is saved. null = not
  // editing; otherwise the working copy of the rows.
  const [editingMiles, setEditingMiles] = useState<{ state: string; miles: string }[] | null>(null);

  const refreshLoad = useCallback(() => {
    setLoad(getLoadById(loadId));
  }, [loadId]);

  // ── State-mileage correction handlers ──
  function startEditMiles() {
    haptics.tapLight();
    setEditingMiles(
      (load?.stateMileage ?? []).map(r => ({
        state: r.state,
        miles: String(Math.round(r.miles)),
      })),
    );
  }

  function updateMileRow(i: number, field: 'state' | 'miles', value: string) {
    setEditingMiles(prev =>
      prev ? prev.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)) : prev,
    );
  }

  function addMileRow() {
    haptics.tapLight();
    setEditingMiles(prev => [...(prev ?? []), { state: '', miles: '' }]);
  }

  function removeMileRow(i: number) {
    haptics.tapLight();
    setEditingMiles(prev => (prev ? prev.filter((_, idx) => idx !== i) : prev));
  }

  const editMilesTotal = (editingMiles ?? []).reduce(
    (s, r) => s + (parseFloat(r.miles) || 0), 0,
  );
  // State rows cover every mile driven — loaded AND the empty run to pickup.
  const drivenMiles   = load ? load.total_miles + (load.deadhead_miles || 0) : 0;
  const editMilesDiff = load ? Math.abs(editMilesTotal - drivenMiles) : 0;

  function saveEditMiles() {
    if (!editingMiles) return;
    const rows = editingMiles
      .map(r => ({ state: r.state.trim().toUpperCase(), miles: parseFloat(r.miles) || 0 }))
      .filter(r => r.state.length === 2 && r.miles > 0);
    updateStateMileageForLoad(loadId, rows);
    setEditingMiles(null);
    refreshLoad();
    haptics.success();
    // Corrections must reach the cloud, or another device re-pulls the old split.
    if (user) pushLoads(user.id);
  }

  useEffect(() => { refreshLoad(); }, [refreshLoad]);

  // Swipe-to-edit entry: jump straight into edit mode once the load resolves.
  const didAutoEdit = useRef(false);
  useEffect(() => {
    if (startInEdit && load && !didAutoEdit.current) {
      didAutoEdit.current = true;
      startEditLoad();
    }
  }, [startInEdit, load]); // eslint-disable-line react-hooks/exhaustive-deps

  // Resolve the BOL photo (private bucket) to a short-lived signed URL for display.
  useEffect(() => {
    let active = true;
    const stored = load?.bol_photo_url;
    if (!stored) { setBolUri(null); return; }
    getBolDisplayUri(stored).then(uri => { if (active) setBolUri(uri); });
    return () => { active = false; };
  }, [load?.bol_photo_url]);

  function handleAddChip(cat: string, defaultLabel: string, defaultAmt: string) {
    // "Other" starts blank so the editable-name placeholder invites typing.
    setPending({ label: cat === 'other' ? '' : defaultLabel, amount: defaultAmt, category: cat });
  }

  function handleConfirmExpense() {
    if (!pending) return;
    const amt = parseFloat(pending.amount);
    if (!amt || amt <= 0) { setPending(null); return; }
    addSingleLoadExpense(loadId, {
      label:    pending.label.trim() || t(`addLoad.expCat.${pending.category}`),
      category: pending.category,
      amount:   amt,
    });
    refreshLoad();
    setPending(null);
    if (user) pushLoads(user.id);
  }

  function handleDeleteExpense(expenseId: string) {
    deleteSingleLoadExpense(expenseId, loadId);
    refreshLoad();
    if (user) pushLoads(user.id);
  }

  // ── Share card ────────────────────────────────────────────────────────────
  const [showShare, setShowShare] = useState(false);

  // ── Full load edit mode ───────────────────────────────────────────────────
  const [editingLoad,  setEditingLoad]  = useState(false);
  const [editGross,    setEditGross]    = useState('');
  const [editStatus,   setEditStatus]   = useState<LoadStatus>('completed');
  const [editEquip,    setEditEquip]    = useState('dry_van');
  const [editBackhaul, setEditBackhaul] = useState(false);
  const [editWeight,   setEditWeight]   = useState('');
  const [editBol,      setEditBol]      = useState('');
  const [editBroker,   setEditBroker]   = useState('');
  const [editBrokerMC, setEditBrokerMC] = useState('');
  const [editNotes,    setEditNotes]    = useState('');
  const [statusOpen,   setStatusOpen]   = useState(false);
  const [equipOpen,    setEquipOpen]    = useState(false);
  const [saving,       setSaving]       = useState(false);

  // Live net pay preview while editing gross
  const editNetPay = useMemo(() => {
    if (!load) return 0;
    const g = parseFloat(editGross) || 0;
    return g - load.fuel_cost_for_load - load.fixed_cost_for_load - load.additional_costs;
  }, [editGross, load]);

  function startEditLoad() {
    if (!load) return;
    setEditGross(String(load.gross_pay));
    setEditStatus((load.status as LoadStatus) || 'completed');
    setEditEquip(load.equipment_type);
    setEditBackhaul(load.is_backhaul === 1);
    setEditWeight(load.weight_lbs > 0 ? String(load.weight_lbs) : '');
    setEditBol(load.bol_number);
    setEditBroker(load.broker_name);
    setEditBrokerMC(load.broker_mc);
    setEditNotes(load.notes);
    setEditingLoad(true);
  }

  // One-tap lifecycle progression: Upcoming → In Progress → Completed.
  function handleProgress() {
    if (!load) return;
    if (load.status === 'upcoming') startLoad(loadId, user?.id);
    else completeLoad(loadId, user?.id);
    refreshLoad();
  }

  function saveEditLoad() {
    if (!load) return;
    setSaving(true);
    updateLoad(loadId, {
      gross_pay:      parseFloat(editGross) || 0,
      status:         editStatus,
      equipment_type: editEquip,
      is_backhaul:    editBackhaul ? 1 : 0,
      weight_lbs:     parseFloat(editWeight) || 0,
      bol_number:     editBol.trim(),
      broker_name:    editBroker.trim(),
      broker_mc:      editBrokerMC.trim(),
      notes:          editNotes.trim(),
    });
    // Contribute to the community rate pool if this edit just completed the load.
    // Idempotent — no-op if it already contributed.
    maybeContributeLoadRate(loadId);
    refreshLoad();
    setSaving(false);
    setEditingLoad(false);
    if (user) pushLoads(user.id);
  }

  if (!load) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.loadingWrap}>
          <Text style={styles.loadingText}>{t('common.loading')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  const netPositive  = (editingLoad ? editNetPay : load.net_pay) >= 0;
  const hasOptional  = load.weight_lbs > 0 || load.bol_number || load.broker_name || load.notes;
  const hasStateMi   = load.stateMileage.length > 0;
  const hasFair      = load.benchmark_fair_pay_min != null && load.benchmark_fair_pay_max != null;
  const displayStatus = editingLoad ? editStatus : load.status;
  const statusColor  = STATUS_COLORS[displayStatus] ?? Colors.textSecondary;
  const verdictColor = load.verdict ? VERDICT_COLORS[load.verdict] : null;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <GridBackground />

      {/* Branded shareable load card */}
      <ShareLoadCard
        visible={showShare}
        onClose={() => setShowShare(false)}
        data={{
          from:     `${load.pickup_city}, ${load.pickup_state}`,
          to:       `${load.delivery_city}, ${load.delivery_state}`,
          miles:    load.total_miles,
          grossPay: load.gross_pay,
          netPay:   load.net_pay,
          netRPM:   load.net_rate_per_mile,
          verdict:  load.verdict,
          date:     fmt(load.date),
        }}
      />

      {/* Header — edit mode swaps close+edit for cancel+save */}
      <View style={styles.header}>
        {editingLoad ? (
          <>
            <TouchableOpacity onPress={() => setEditingLoad(false)} activeOpacity={0.7} style={styles.editCancelBtn}>
              <Text style={styles.editCancelText}>{t('common.cancel')}</Text>
            </TouchableOpacity>
            <Text style={styles.headerTitle} numberOfLines={1}>{t('loadDetail.editTitle')}</Text>
            <TouchableOpacity
              onPress={saveEditLoad}
              disabled={saving}
              activeOpacity={0.7}
              style={styles.editSaveBtn}
            >
              <Text style={[styles.editSaveText, saving && { opacity: 0.5 }]}>{t('common.save')}</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerEyebrow}>{t('loadDetail.eyebrow')}</Text>
              {/* Two lines, not one: with three header buttons a single line cut
                  "Atlanta → Charlotte" to "Atlanta → Cha…" even on a Pro Max. */}
              <Text style={styles.headerTitle} numberOfLines={2}>
                {load.pickup_city} → {load.delivery_city}
              </Text>
              <AccentRule style={{ marginTop: 7 }} />
            </View>
            <TouchableOpacity style={styles.editIconBtn} onPress={() => setShowShare(true)} activeOpacity={0.7}>
              <Ionicons name="share-outline" size={18} color={Colors.textSecondary} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.editIconBtn} onPress={startEditLoad} activeOpacity={0.7}>
              <Ionicons name="pencil-outline" size={18} color={Colors.textSecondary} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.7}>
              <Ionicons name="close" size={20} color={Colors.textSecondary} />
            </TouchableOpacity>
          </>
        )}
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      >

        {/* Date + status badge — status tappable in edit mode */}
        <View style={styles.badgeRow}>
          <Text style={styles.dateLabel}>{fmt(load.date)}</Text>
          <View style={styles.badges}>
            <TouchableOpacity
              style={[styles.badge, { backgroundColor: statusColor + '20', borderColor: statusColor + '50' }]}
              onPress={editingLoad ? () => setStatusOpen(true) : undefined}
              activeOpacity={editingLoad ? 0.7 : 1}
            >
              <Text style={[styles.badgeText, { color: statusColor }]}>
                {STATUS_I18N[displayStatus] ? t(`addLoad.statuses.${STATUS_I18N[displayStatus]}`) : displayStatus}
              </Text>
              {editingLoad && <Ionicons name="chevron-down" size={11} color={statusColor} style={{ marginLeft: 3 }} />}
            </TouchableOpacity>
            {!editingLoad && load.verdict && (
              <View style={[styles.badge, { backgroundColor: (verdictColor ?? Colors.primary) + '20', borderColor: (verdictColor ?? Colors.primary) + '50' }]}>
                <Text style={[styles.badgeText, { color: verdictColor ?? Colors.primary }]}>
                  {t(`loadDetail.verdict.${load.verdict}`)}
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* Route card */}
        <View style={styles.routeCard}>
          <View style={styles.routeEndpoint}>
            <View style={[styles.routeDot, { backgroundColor: Colors.textSecondary }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.routeCity}>{load.pickup_city}, {load.pickup_state}</Text>
              {!!load.pickup_address && (
                <Text style={styles.routeAddress} numberOfLines={1}>{load.pickup_address}</Text>
              )}
            </View>
          </View>
          <View style={styles.routeLineWrap}>
            <View style={styles.routeLine} />
            <Text style={styles.routeMiles}>
              {Math.round(load.total_miles).toLocaleString()} mi
              {load.deadhead_miles > 0
                ? ` ${t('loadDetail.plusDeadhead', { miles: Math.round(load.deadhead_miles).toLocaleString() })}`
                : ''}
            </Text>
          </View>
          <View style={styles.routeEndpoint}>
            <View style={[styles.routeDot, { backgroundColor: Colors.primary }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.routeCity}>{load.delivery_city}, {load.delivery_state}</Text>
              {!!load.delivery_address && (
                <Text style={styles.routeAddress} numberOfLines={1}>{load.delivery_address}</Text>
              )}
            </View>
          </View>
        </View>

        {/* One-tap lifecycle progression — the obvious next step for a live load */}
        {!editingLoad && (load.status === 'upcoming' || load.status === 'in_progress') && (
          <TouchableOpacity style={styles.progressBtn} onPress={handleProgress} activeOpacity={0.85}>
            <Ionicons
              name={load.status === 'upcoming' ? 'play' : 'checkmark-circle'}
              size={18}
              color={Colors.onPrimary}
            />
            <Text style={styles.progressBtnText}>
              {load.status === 'upcoming' ? t('loadDetail.startLoad') : t('loadDetail.markComplete')}
            </Text>
          </TouchableOpacity>
        )}

        {/* P&L card */}
        <Text style={styles.sectionHeader}>{t('loadDetail.payCosts')}</Text>
        <View style={styles.card}>
          <View style={styles.plHero}>
            <View style={styles.plHeroLeft}>
              <Text style={styles.plHeroLabel}>{t('loadDetail.netPay')}</Text>
              <Text
                style={[styles.plHeroValue, { color: netPositive ? Colors.primary : Colors.danger }]}
                numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.2}
              >
                {netPositive ? '+' : '-'}${money(Math.abs(editingLoad ? editNetPay : load.net_pay))}
              </Text>
            </View>
            <View style={styles.plHeroDivider} />
            <View style={styles.plHeroRight}>
              <Text style={styles.plHeroLabel}>{t('loadDetail.grossPay')}</Text>
              {editingLoad ? (
                <View style={styles.editGrossWrap}>
                  <Text style={styles.editGrossDollar}>$</Text>
                  <TextInput
                    style={styles.editGrossInput}
                    value={editGross}
                    onChangeText={setEditGross}
                    keyboardType="decimal-pad"
                    placeholder="0"
                    placeholderTextColor={Colors.textTertiary}
                    selectTextOnFocus
                  />
                </View>
              ) : (
                <Text style={styles.plHeroGross} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.2}>${money(load.gross_pay)}</Text>
              )}
            </View>
          </View>
          <Divider />
          <DetailRow label={t('loadDetail.fuelCost')}   value={`$${money(load.fuel_cost_for_load)}`} />
          <Divider />
          <DetailRow label={t('loadDetail.fixedCost')}  value={`$${money(load.fixed_cost_for_load)}`} />
          {/* ── Expense rows — editable ── */}
          {(load.loadExpenses?.length > 0 || editingExp) && (
            <>
              <Divider />
              {/* Edit / Done toggle */}
              <View style={styles.expEditHeader}>
                <Text style={styles.expEditLabel}>{t('loadDetail.deductions')}</Text>
                <TouchableOpacity
                  onPress={() => { setEditingExp(e => !e); setPending(null); }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={styles.expEditToggle}>
                    {editingExp ? t('common.done') : t('common.edit')}
                  </Text>
                </TouchableOpacity>
              </View>

              {load.loadExpenses.map((e) => (
                <View key={e.id} style={styles.expRow}>
                  <Text style={styles.expRowLabel} numberOfLines={1}>{e.label}</Text>
                  <Text style={styles.expRowAmount}>-${money(e.amount)}</Text>
                  {editingExp && (
                    <TouchableOpacity
                      onPress={() => handleDeleteExpense(e.id)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="close-circle" size={18} color={Colors.danger} />
                    </TouchableOpacity>
                  )}
                </View>
              ))}

              {/* Pending add row */}
              {editingExp && pending && (
                <View style={styles.expPendingRow}>
                  <Ionicons name="pencil-outline" size={13} color={Colors.textTertiary} />
                  <TextInput
                    style={styles.expPendingLabel}
                    value={pending.label}
                    onChangeText={(v) => setPending(p => p ? { ...p, label: v } : p)}
                    placeholder={t('addLoad.expLabelPlaceholder')}
                    placeholderTextColor={Colors.textTertiary}
                    autoFocus={pending.category === 'other'}
                  />
                  <View style={styles.expPendingAmtWrap}>
                    <Text style={styles.expPendingDollar}>$</Text>
                    <TextInput
                      style={styles.expPendingAmt}
                      value={pending.amount}
                      onChangeText={(v) => setPending(p => p ? { ...p, amount: v } : p)}
                      keyboardType="decimal-pad"
                      placeholder="0"
                      placeholderTextColor={Colors.textTertiary}
                      autoFocus={pending.category !== 'other'}
                    />
                  </View>
                  <TouchableOpacity onPress={handleConfirmExpense} style={styles.expConfirmBtn}>
                    <Ionicons name="checkmark" size={16} color={Colors.onPrimary} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setPending(null)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="close" size={16} color={Colors.textSecondary} />
                  </TouchableOpacity>
                </View>
              )}

              {/* Quick-add chips — visible in edit mode */}
              {editingExp && !pending && (
                <View style={styles.expChips}>
                  {EXPENSE_CATS.map(({ cat, labelKey, defaultAmt }) => (
                    <TouchableOpacity
                      key={cat}
                      style={styles.expChip}
                      onPress={() => handleAddChip(cat, t(labelKey), defaultAmt)}
                      activeOpacity={0.75}
                    >
                      <Ionicons name="add" size={12} color={Colors.textSecondary} />
                      <Text style={styles.expChipText}>{t(labelKey)}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </>
          )}

          {/* "Add expense" entry point when no expenses yet and not editing */}
          {!editingExp && (load.loadExpenses?.length ?? 0) === 0 && (
            <>
              <Divider />
              <TouchableOpacity
                style={styles.expAddRow}
                onPress={() => setEditingExp(true)}
                activeOpacity={0.7}
              >
                <Ionicons name="add-circle-outline" size={16} color={Colors.primary} />
                <Text style={styles.expAddRowText}>{t('loadDetail.addExpense')}</Text>
              </TouchableOpacity>
            </>
          )}

          {load.additional_costs > 0 && (
            <><Divider /><DetailRow label={t('loadDetail.deductionsTotal')} value={`-$${money(load.additional_costs)}`} valueColor={Colors.danger} /></>
          )}
          <Divider />
          <DetailRow label={t('loadDetail.grossRPM')}   value={`$${load.gross_rate_per_mile.toFixed(3)}/mi`} />
          <Divider />
          <DetailRow
            label={t('loadDetail.netRPM')}
            value={`$${load.net_rate_per_mile.toFixed(3)}/mi`}
            valueColor={netPositive ? Colors.primary : Colors.danger}
          />
          {hasFair && (
            <>
              <Divider />
              <DetailRow
                label={t('loadDetail.fairMarketRange')}
                value={`$${money(load.benchmark_fair_pay_min!)}–$${money(load.benchmark_fair_pay_max!)}`}
              />
            </>
          )}
        </View>

        {/* Load info */}
        <Text style={styles.sectionHeader}>{t('loadDetail.loadInfo')}</Text>
        <View style={styles.card}>
          {/* Equipment type */}
          {editingLoad ? (
            <TouchableOpacity style={styles.editPickerRow} onPress={() => setEquipOpen(true)} activeOpacity={0.7}>
              <Text style={styles.editPickerLabel}>{t('loadDetail.equipmentType')}</Text>
              <View style={styles.editPickerRight}>
                <Text style={styles.editPickerValue}>{t(`addLoad.loadTypes.${editEquip}`)}</Text>
                <Ionicons name="chevron-forward" size={15} color={Colors.textTertiary} />
              </View>
            </TouchableOpacity>
          ) : (
            <DetailRow label={t('loadDetail.equipmentType')} value={t(`addLoad.loadTypes.${load.equipment_type}`)} />
          )}

          {/* Backhaul */}
          <Divider />
          {editingLoad ? (
            <View style={styles.editToggleRow}>
              <Text style={styles.editPickerLabel}>{t('loadDetail.backhaul')}</Text>
              <Switch
                value={editBackhaul}
                onValueChange={setEditBackhaul}
                trackColor={{ false: Colors.surfaceHigh, true: Colors.primaryMid }}
                thumbColor={editBackhaul ? Colors.primary : Colors.textTertiary}
              />
            </View>
          ) : (
            load.is_backhaul === 1 && <DetailRow label={t('loadDetail.backhaul')} value={t('loadDetail.yes')} valueColor={Colors.secondary} />
          )}

          {/* Editable detail fields */}
          {editingLoad ? (
            <>
              <Divider />
              <View style={styles.editFieldRow}>
                <Text style={styles.editFieldLabel}>{t('loadDetail.weight')}</Text>
                <TextInput
                  style={styles.editFieldInput}
                  value={editWeight}
                  onChangeText={setEditWeight}
                  keyboardType="decimal-pad"
                  placeholder="lbs"
                  placeholderTextColor={Colors.textTertiary}
                />
              </View>
              <Divider />
              <View style={styles.editFieldRow}>
                <Text style={styles.editFieldLabel}>{t('loadDetail.bol')}</Text>
                <TextInput style={styles.editFieldInput} value={editBol} onChangeText={setEditBol} placeholder="BOL #" placeholderTextColor={Colors.textTertiary} />
              </View>
              <Divider />
              <View style={styles.editFieldRow}>
                <Text style={styles.editFieldLabel}>{t('loadDetail.broker')}</Text>
                <TextInput style={styles.editFieldInput} value={editBroker} onChangeText={setEditBroker} placeholder="Broker name" placeholderTextColor={Colors.textTertiary} />
              </View>
              <Divider />
              <View style={styles.editFieldRow}>
                <Text style={styles.editFieldLabel}>MC #</Text>
                <TextInput style={styles.editFieldInput} value={editBrokerMC} onChangeText={setEditBrokerMC} placeholder="MC number" placeholderTextColor={Colors.textTertiary} />
              </View>
              <Divider />
              <View style={[styles.editFieldRow, { alignItems: 'flex-start', paddingVertical: 12 }]}>
                <Text style={[styles.editFieldLabel, { paddingTop: 2 }]}>{t('loadDetail.notes')}</Text>
                <TextInput
                  style={[styles.editFieldInput, { minHeight: 60, textAlignVertical: 'top' }]}
                  value={editNotes}
                  onChangeText={setEditNotes}
                  placeholder="Notes"
                  placeholderTextColor={Colors.textTertiary}
                  multiline
                />
              </View>
            </>
          ) : (
            hasOptional && (
              <>
                {load.weight_lbs > 0 && <><Divider /><DetailRow label={t('loadDetail.weight')} value={`${load.weight_lbs.toLocaleString()} lbs`} /></>}
                {!!load.bol_number   && <><Divider /><DetailRow label={t('loadDetail.bol')} value={load.bol_number} /></>}
                {!!load.broker_name  && <><Divider /><DetailRow label={t('loadDetail.broker')} value={load.broker_name + (load.broker_mc ? ` (MC ${load.broker_mc})` : '')} /></>}
                {!!load.notes        && <><Divider /><DetailRow label={t('loadDetail.notes')} value={load.notes} /></>}
              </>
            )
          )}
        </View>

        {/* BOL photo */}
        {!!bolUri && (
          <>
            <Text style={styles.sectionHeader}>{t('loadDetail.bolPhoto')}</Text>
            <TouchableOpacity activeOpacity={0.9} onPress={() => setPhotoOpen(true)}>
              <Image source={{ uri: bolUri }} style={styles.bolPhoto} resizeMode="cover" />
            </TouchableOpacity>
          </>
        )}

        {/* State mileage — editable, because IFTA is only an estimate */}
        {(hasStateMi || editingMiles) && (
          <>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeader}>{t('loadDetail.stateMileage')}</Text>
              {!editingMiles ? (
                <TouchableOpacity onPress={startEditMiles} activeOpacity={0.7}>
                  <Text style={styles.sectionAction}>{t('common.edit')}</Text>
                </TouchableOpacity>
              ) : (
                <View style={styles.sectionActions}>
                  <TouchableOpacity onPress={() => setEditingMiles(null)} activeOpacity={0.7}>
                    <Text style={styles.sectionActionMuted}>{t('common.cancel')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={saveEditMiles} activeOpacity={0.7}>
                    <Text style={styles.sectionAction}>{t('common.save')}</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            <View style={styles.card}>
              {!editingMiles ? (
                <>
                  {load.stateMileage.map((row, i) => (
                    <React.Fragment key={row.state}>
                      {i > 0 && <Divider />}
                      <DetailRow label={row.state} value={`${Math.round(row.miles).toLocaleString()} mi`} />
                    </React.Fragment>
                  ))}
                </>
              ) : (
                <>
                  {editingMiles.map((row, i) => (
                    <React.Fragment key={i}>
                      {i > 0 && <Divider />}
                      <View style={styles.smEditRow}>
                        <TextInput
                          style={styles.smStateInput}
                          value={row.state}
                          onChangeText={(v) => updateMileRow(i, 'state', v.toUpperCase().slice(0, 2))}
                          placeholder="ST"
                          placeholderTextColor={Colors.textTertiary}
                          autoCapitalize="characters"
                          maxLength={2}
                        />
                        <TextInput
                          style={styles.smMilesInput}
                          value={row.miles}
                          onChangeText={(v) => updateMileRow(i, 'miles', v.replace(/[^0-9.]/g, ''))}
                          placeholder="0"
                          placeholderTextColor={Colors.textTertiary}
                          keyboardType="decimal-pad"
                        />
                        <Text style={styles.smUnit}>mi</Text>
                        <TouchableOpacity onPress={() => removeMileRow(i)} activeOpacity={0.7} style={styles.smRemove}>
                          <Ionicons name="close-circle" size={20} color={Colors.danger} />
                        </TouchableOpacity>
                      </View>
                    </React.Fragment>
                  ))}
                  <Divider />
                  <TouchableOpacity style={styles.smAddRow} onPress={addMileRow} activeOpacity={0.7}>
                    <Ionicons name="add-circle-outline" size={18} color={Colors.primary} />
                    <Text style={styles.smAddText}>{t('loadDetail.addState')}</Text>
                  </TouchableOpacity>
                  <Divider />
                  <View style={styles.smTotalRow}>
                    <Text style={styles.smTotalLabel}>{t('loadDetail.stateMilesTotal')}</Text>
                    <Text style={[
                      styles.smTotalValue,
                      editMilesDiff > 5 && styles.smTotalValueWarn,
                    ]}>
                      {Math.round(editMilesTotal).toLocaleString()} / {Math.round(drivenMiles).toLocaleString()} mi
                    </Text>
                  </View>
                  {editMilesDiff > 5 && (
                    <Text style={styles.smWarn}>
                      {t('loadDetail.stateMilesMismatch', { diff: Math.round(editMilesDiff).toLocaleString() })}
                    </Text>
                  )}
                </>
              )}
            </View>
          </>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Status picker */}
      <Modal visible={statusOpen} transparent animationType="fade" onRequestClose={() => setStatusOpen(false)}>
        <Pressable style={styles.pickerBackdrop} onPress={() => setStatusOpen(false)}>
          <Pressable style={styles.pickerSheet} onPress={e => e.stopPropagation()}>
            <View style={styles.pickerHandle} />
            <Text style={styles.pickerTitle}>{t('addLoad.status')}</Text>
            {STATUSES.map(s => (
              <TouchableOpacity
                key={s}
                style={[styles.pickerOption, s === editStatus && styles.pickerOptionActive]}
                onPress={() => { setEditStatus(s); setStatusOpen(false); }}
                activeOpacity={0.8}
              >
                <Text style={[styles.pickerOptionText, s === editStatus && styles.pickerOptionTextActive]}>
                  {STATUS_I18N[s] ? t(`addLoad.statuses.${STATUS_I18N[s]}`) : s}
                </Text>
                {s === editStatus && <Ionicons name="checkmark" size={20} color={Colors.primary} />}
              </TouchableOpacity>
            ))}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Equipment picker */}
      <Modal visible={equipOpen} transparent animationType="fade" onRequestClose={() => setEquipOpen(false)}>
        <Pressable style={styles.pickerBackdrop} onPress={() => setEquipOpen(false)}>
          <Pressable style={styles.pickerSheet} onPress={e => e.stopPropagation()}>
            <View style={styles.pickerHandle} />
            <Text style={styles.pickerTitle}>{t('addLoad.loadType')}</Text>
            <ScrollView style={{ maxHeight: 320 }} showsVerticalScrollIndicator={false}>
              {LOAD_TYPES.map(type => (
                <TouchableOpacity
                  key={type}
                  style={[styles.pickerOption, type === editEquip && styles.pickerOptionActive]}
                  onPress={() => { setEditEquip(type); setEquipOpen(false); }}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.pickerOptionText, type === editEquip && styles.pickerOptionTextActive]}>
                    {t(`addLoad.loadTypes.${type}`)}
                  </Text>
                  {type === editEquip && <Ionicons name="checkmark" size={20} color={Colors.primary} />}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Full-screen BOL photo viewer */}
      <Modal visible={photoOpen} transparent animationType="fade" onRequestClose={() => setPhotoOpen(false)}>
        <TouchableOpacity style={styles.viewerOverlay} activeOpacity={1} onPress={() => setPhotoOpen(false)}>
          {!!bolUri && (
            <Image source={{ uri: bolUri }} style={styles.viewerImage} resizeMode="contain" />
          )}
          <View style={styles.viewerClose}>
            <Ionicons name="close" size={22} color="#fff" />
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const makeStyles = (Colors: ThemeColors) => StyleSheet.create({
  safe:        { flex: 1, backgroundColor: Colors.background },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingText: { fontFamily: FontFamily.regular, fontSize: FontSize.body, color: Colors.textSecondary },

  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: Spacing.screenH, paddingTop: 20, paddingBottom: 12,
    gap: 12,
  },
  headerEyebrow: { ...sectionLabel(Colors), marginBottom: 3 },
  headerTitle:   { fontFamily: FontFamily.monoBold, fontSize: FontSize.subtitle, color: Colors.textPrimary },
  closeBtn: {
    width: 36, height: 36, borderRadius: Radius.pill,
    backgroundColor: Colors.surfaceHigh, borderWidth: 1, borderColor: Colors.border,
    alignItems: 'center', justifyContent: 'center',
  },

  bolPhoto: {
    width: '100%', height: 200,
    borderRadius: Radius.md,
    borderWidth: 1, borderColor: Colors.border,
    marginBottom: 24,
    backgroundColor: Colors.surface,
  },
  viewerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.94)', alignItems: 'center', justifyContent: 'center' },
  viewerImage:   { width: '100%', height: '85%' },
  viewerClose: {
    position: 'absolute', top: 56, right: 20,
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center', justifyContent: 'center',
  },

  content: { paddingHorizontal: Spacing.screenH, paddingBottom: 20 },

  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16, flexWrap: 'wrap' },
  // Natural width (not flex:1's zero basis) so the badges wrap below the date
  // instead of squeezing it into a four-line column on narrow phones.
  dateLabel: { fontFamily: FontFamily.regular, fontSize: FontSize.label, color: Colors.textSecondary, flexGrow: 1, flexShrink: 0 },
  badges:    { flexDirection: 'row', gap: 6 },
  badge: {
    borderWidth: 1, borderRadius: Radius.pill,
    paddingHorizontal: 10, paddingVertical: 4,
  },
  badgeText: { fontFamily: FontFamily.monoSemiBold, fontSize: FontSize.caption },

  routeCard: {
    backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border,
    borderRadius: Radius.md, padding: Spacing.cardPad, marginBottom: 24,
  },
  routeEndpoint: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  routeDot: { width: 10, height: 10, borderRadius: 5, marginTop: 4, flexShrink: 0 },
  routeCity: { fontFamily: FontFamily.monoSemiBold, fontSize: FontSize.body, color: Colors.textPrimary, marginBottom: 2 },
  routeAddress: { fontFamily: FontFamily.regular, fontSize: FontSize.caption, color: Colors.textSecondary },
  routeLineWrap: { flexDirection: 'row', alignItems: 'center', marginLeft: 16, paddingVertical: 6, gap: 10 },
  routeLine: { width: 2, height: 28, backgroundColor: Colors.border, borderRadius: 1 },
  routeMiles: { fontFamily: FontFamily.regular, fontSize: FontSize.caption, color: Colors.textSecondary },

  // Lifecycle progression button (Start Load / Mark Complete)
  progressBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: Colors.primary, borderRadius: Radius.md,
    paddingVertical: 15, marginTop: -8, marginBottom: 24,
    shadowColor: Colors.primary, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.35, shadowRadius: 10, elevation: 8,
  },
  progressBtnText: { fontFamily: FontFamily.semiBold, fontSize: FontSize.body, color: Colors.onPrimary },

  sectionHeader: { ...sectionLabel(Colors), marginBottom: 10, paddingLeft: 4 },

  // ── State-mileage correction (IFTA) ──
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionActions:   { flexDirection: 'row', gap: 16 },
  sectionAction:    { fontFamily: FontFamily.semiBold, fontSize: FontSize.label, color: Colors.primary, marginBottom: 10 },
  sectionActionMuted: { fontFamily: FontFamily.medium, fontSize: FontSize.label, color: Colors.textSecondary, marginBottom: 10 },
  smEditRow:   { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 14, gap: 10 },
  smStateInput: {
    width: 52, height: 38, borderRadius: Radius.sm, borderWidth: 1, borderColor: Colors.border,
    backgroundColor: Colors.surface, color: Colors.textPrimary, textAlign: 'center',
    fontFamily: FontFamily.monoRegular, fontSize: FontSize.body,
  },
  smMilesInput: {
    flex: 1, height: 38, borderRadius: Radius.sm, borderWidth: 1, borderColor: Colors.border,
    backgroundColor: Colors.surface, color: Colors.textPrimary, paddingHorizontal: 10,
    fontFamily: FontFamily.monoRegular, fontSize: FontSize.body, textAlign: 'right',
  },
  smUnit:    { fontFamily: FontFamily.medium, fontSize: FontSize.label, color: Colors.textSecondary, width: 20 },
  smRemove:  { padding: 2 },
  smAddRow:  { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12, paddingHorizontal: 14 },
  smAddText: { fontFamily: FontFamily.semiBold, fontSize: FontSize.label, color: Colors.primary },
  smTotalRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 12, paddingHorizontal: 14,
  },
  smTotalLabel:     { fontFamily: FontFamily.medium, fontSize: FontSize.label, color: Colors.textSecondary },
  smTotalValue:     { fontFamily: FontFamily.monoRegular, fontSize: FontSize.label, color: Colors.textPrimary },
  smTotalValueWarn: { color: Colors.secondary },
  smWarn: {
    fontFamily: FontFamily.regular, fontSize: FontSize.caption, color: Colors.secondary,
    paddingHorizontal: 14, paddingBottom: 12, lineHeight: 16,
  },

  card: {
    backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border,
    borderRadius: Radius.md, marginBottom: 24, overflow: 'hidden',
  },

  plHero: { flexDirection: 'row', alignItems: 'center', padding: Spacing.cardPad },
  plHeroLeft:   { flex: 1 },
  plHeroRight:  { flex: 1, alignItems: 'flex-end' },
  plHeroDivider: { width: 1, height: 40, backgroundColor: Colors.border, marginHorizontal: 16 },
  plHeroLabel:  { ...sectionLabel(Colors), fontSize: 9, marginBottom: 6 },
  plHeroValue:  { fontFamily: FontFamily.monoBold, fontSize: FontSize.cardNumber, letterSpacing: -0.5 },
  plHeroGross:  { fontFamily: FontFamily.monoSemiBold, fontSize: FontSize.subtitle, color: Colors.textPrimary },

  rowDivider:  { height: 1, backgroundColor: Colors.borderSubtle, marginHorizontal: Spacing.cardPad },

  detailRow:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 13, paddingHorizontal: Spacing.cardPad },
  detailLabel: { fontFamily: FontFamily.regular, fontSize: FontSize.body, color: Colors.textSecondary },
  detailValue: { fontFamily: FontFamily.monoSemiBold, fontSize: FontSize.body, color: Colors.textPrimary, textAlign: 'right', flex: 1, marginLeft: 16 },

  // Header edit mode buttons
  editCancelBtn: { paddingHorizontal: 4, paddingVertical: 6 },
  editCancelText: { fontFamily: FontFamily.medium, fontSize: FontSize.body, color: Colors.textSecondary },
  editSaveBtn: { paddingHorizontal: 4, paddingVertical: 6 },
  editSaveText: { fontFamily: FontFamily.monoBold, fontSize: FontSize.body, color: Colors.primary },
  editIconBtn: {
    width: 34, height: 34, borderRadius: Radius.pill,
    backgroundColor: Colors.surfaceHigh, borderWidth: 1, borderColor: Colors.border,
    alignItems: 'center', justifyContent: 'center', marginRight: 8,
  },

  // Gross pay edit in hero
  editGrossWrap: { flexDirection: 'row', alignItems: 'center' },
  editGrossDollar: { fontFamily: FontFamily.monoBold, fontSize: FontSize.subtitle, color: Colors.textSecondary, marginRight: 2 },
  editGrossInput: {
    fontFamily: FontFamily.monoBold, fontSize: FontSize.subtitle, color: Colors.textPrimary,
    borderBottomWidth: 1.5, borderBottomColor: Colors.primary, minWidth: 80,
    padding: 0, textAlign: 'right',
  },

  // Load info edit fields
  editPickerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 13, paddingHorizontal: Spacing.cardPad,
  },
  editPickerLabel: { fontFamily: FontFamily.regular, fontSize: FontSize.body, color: Colors.textSecondary },
  editPickerRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  editPickerValue: { fontFamily: FontFamily.monoSemiBold, fontSize: FontSize.body, color: Colors.textPrimary },
  editToggleRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 10, paddingHorizontal: Spacing.cardPad,
  },
  editFieldRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 8, paddingHorizontal: Spacing.cardPad, gap: 12,
  },
  editFieldLabel: { fontFamily: FontFamily.regular, fontSize: FontSize.body, color: Colors.textSecondary, width: 80 },
  editFieldInput: {
    flex: 1, fontFamily: FontFamily.monoSemiBold, fontSize: FontSize.body, color: Colors.textPrimary,
    borderBottomWidth: 1, borderBottomColor: Colors.border, padding: 0, paddingBottom: 4,
  },

  // Picker modals (status + equipment)
  pickerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  pickerSheet: {
    backgroundColor: Colors.surface, borderTopLeftRadius: Radius.md, borderTopRightRadius: Radius.md,
    paddingBottom: 32, paddingHorizontal: Spacing.screenH,
  },
  pickerHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: Colors.border, alignSelf: 'center', marginTop: 12, marginBottom: 8 },
  pickerTitle: { fontFamily: FontFamily.monoBold, fontSize: FontSize.subtitle, color: Colors.textPrimary, paddingVertical: 14 },
  pickerOption: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14, borderTopWidth: 1, borderTopColor: Colors.borderSubtle },
  pickerOptionActive: { },
  pickerOptionText: { fontFamily: FontFamily.medium, fontSize: FontSize.body, color: Colors.textPrimary },
  pickerOptionTextActive: { color: Colors.primary },

  // Expense editing
  expEditHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 10, paddingHorizontal: Spacing.cardPad,
  },
  expEditLabel: { fontFamily: FontFamily.medium, fontSize: FontSize.caption, color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5 },
  expEditToggle: { fontFamily: FontFamily.monoSemiBold, fontSize: FontSize.label, color: Colors.primary },
  expRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingVertical: 10, paddingHorizontal: Spacing.cardPad,
    borderTopWidth: 1, borderTopColor: Colors.borderSubtle,
  },
  expRowLabel: { flex: 1, fontFamily: FontFamily.regular, fontSize: FontSize.body, color: Colors.textSecondary },
  expRowAmount: { fontFamily: FontFamily.monoSemiBold, fontSize: FontSize.body, color: Colors.danger },
  expPendingRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingVertical: 8, paddingHorizontal: Spacing.cardPad,
    backgroundColor: Colors.surfaceHigh,
    borderTopWidth: 1, borderTopColor: Colors.borderSubtle,
  },
  expPendingLabel: {
    flex: 1, fontFamily: FontFamily.regular, fontSize: FontSize.label,
    color: Colors.textPrimary, padding: 0,
  },
  expPendingAmtWrap: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  expPendingDollar: { fontFamily: FontFamily.medium, fontSize: FontSize.label, color: Colors.textSecondary },
  expPendingAmt: {
    width: 70, fontFamily: FontFamily.monoSemiBold, fontSize: FontSize.label,
    color: Colors.textPrimary, textAlign: 'right', padding: 0,
  },
  expConfirmBtn: {
    backgroundColor: Colors.primary, borderRadius: Radius.sm,
    padding: 5, alignItems: 'center', justifyContent: 'center',
  },
  expChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, paddingHorizontal: Spacing.cardPad, paddingVertical: 10, borderTopWidth: 1, borderTopColor: Colors.borderSubtle },
  expChip: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    backgroundColor: Colors.surfaceHigh, borderRadius: Radius.pill,
    paddingHorizontal: 10, paddingVertical: 6,
    borderWidth: 1, borderColor: Colors.border,
  },
  expChipText: { fontFamily: FontFamily.medium, fontSize: FontSize.caption, color: Colors.textSecondary },
  expAddRow: {
    flexDirection: 'row', alignItems: 'center', gap: 7,
    paddingVertical: 12, paddingHorizontal: Spacing.cardPad,
  },
  expAddRowText: { fontFamily: FontFamily.medium, fontSize: FontSize.label, color: Colors.primary },
});
