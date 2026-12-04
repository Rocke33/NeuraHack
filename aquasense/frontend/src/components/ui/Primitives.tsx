import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { Line, LineChart, ResponsiveContainer } from 'recharts';
import { useAppStore } from '../../store/useAppStore';
import type { RiskCategory } from '../../types/api';

export function RiskBadge({ category }: { category: RiskCategory | string }) {
  const styles: Record<string, string> = {
    CRITICAL: 'bg-red-500/15 text-red-400 border-red-500/40',
    HIGH: 'bg-orange-500/15 text-orange-400 border-orange-500/40',
    VERIFY_FIRST: 'bg-amber-500/15 text-amber-400 border-amber-500/40',
    MEDIUM: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    ARTIFACT_REVIEW: 'bg-violet-500/15 text-violet-300 border-violet-500/40',
    LOW: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
        styles[category] ?? 'bg-slate-500/15 text-slate-300 border-slate-500/30'
      }`}
    >
      {category}
    </span>
  );
}

export function ConfidenceBadge({ confidence, label }: { confidence: number; label: string }) {
  const color =
    label === 'high'
      ? 'text-emerald-400 border-emerald-500/35 bg-emerald-500/10'
      : label === 'moderate'
      ? 'text-amber-400 border-amber-500/35 bg-amber-500/10'
      : 'text-red-400 border-red-500/35 bg-red-500/10';
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${color}`}>
      {Math.round(confidence * 100)}% {label}
    </span>
  );
}

export function StatCard({
  title,
  value,
  subtext,
  tooltip,
  icon,
  tone = 'blue',
  sparkline,
}: {
  title: string;
  value: string | number;
  subtext?: string;
  tooltip: string;
  icon: ReactNode;
  tone?: 'blue' | 'red' | 'amber' | 'emerald' | 'cyan' | 'violet';
  sparkline?: number[];
}) {
  const accents: Record<string, string> = {
    blue: 'text-blue-400 bg-blue-500/10 border-blue-500/20',
    red: 'text-red-400 bg-red-500/10 border-red-500/20',
    amber: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
    emerald: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
    cyan: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/20',
    violet: 'text-violet-400 bg-violet-500/10 border-violet-500/20',
  };
  const strokeColors: Record<string, string> = {
    blue: '#3B82F6',
    red: '#EF4444',
    amber: '#F59E0B',
    emerald: '#10B981',
    cyan: '#06B6D4',
    violet: '#8B5CF6',
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="aqua-card rounded-xl p-4 shadow-sm hover:border-blue-500/40"
      title={tooltip}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-medium text-slate-400">{title}</p>
          <p className="text-2xl font-bold tracking-tight mt-1">{value}</p>
        </div>
        <div className={`p-2 rounded-lg border ${accents[tone]}`}>{icon}</div>
      </div>
      <div className="flex items-end justify-between mt-3 gap-2">
        <span className="text-[11px] text-slate-400 leading-tight">{subtext}</span>
        {sparkline && sparkline.length > 1 && (
          <div className="w-20 h-7 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sparkline.map((v, i) => ({ i, v }))}>
                <Line type="monotone" dataKey="v" stroke={strokeColors[tone]} strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </motion.div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
      <div>
        <h2 className="text-xl font-bold tracking-tight">{title}</h2>
        <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function LoadingSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-14 rounded-xl bg-slate-800/40 border border-slate-700/30" />
      ))}
    </div>
  );
}

export function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="aqua-card rounded-xl p-8 text-center">
      <p className="text-sm font-semibold">{title}</p>
      <p className="text-xs text-slate-400 mt-1">{description}</p>
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-xl p-4 bg-red-500/10 border border-red-500/30 text-red-300 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-xs">
        <XCircle className="w-4 h-4 shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          onClick={onRetry}
          className="px-3 py-1 rounded-md bg-red-500/20 hover:bg-red-500/30 text-xs font-semibold"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function ToastHost() {
  const { toasts, dismissToast } = useAppStore();
  if (toasts.length === 0) return null;
  const icons = {
    info: <Info className="w-4 h-4 text-blue-400" />,
    success: <CheckCircle2 className="w-4 h-4 text-emerald-400" />,
    warning: <AlertTriangle className="w-4 h-4 text-amber-400" />,
    error: <XCircle className="w-4 h-4 text-red-400" />,
  };
  return (
    <div className="fixed bottom-4 right-4 z-[9999] space-y-2 w-80">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="aqua-card rounded-xl p-3 shadow-xl border border-blue-500/30 flex items-start gap-2.5"
        >
          <div className="mt-0.5">{icons[t.tone]}</div>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold">{t.title}</div>
            {t.description && <div className="text-[11px] text-slate-400 mt-0.5">{t.description}</div>}
          </div>
          <button onClick={() => dismissToast(t.id)} className="text-slate-400 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm Action',
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[9998] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="aqua-card rounded-2xl p-5 max-w-md w-full shadow-2xl space-y-3 border border-blue-500/35">
        <div className="text-sm font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400" />
          <span>{title}</span>
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">{message}</p>
        <div className="flex justify-end gap-2 pt-2">
          <button
            onClick={onCancel}
            className="px-3.5 py-1.5 rounded-lg aqua-elevated text-xs font-semibold hover:border-slate-500"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

