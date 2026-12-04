import { useEffect, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  BarChart3,
  Bell,
  Brain,
  Briefcase,
  CheckCircle2,
  ClipboardList,
  Compass,
  Cpu,
  Database,
  Droplets,
  FileSearch,
  GitMerge,
  HeartPulse,
  LayoutDashboard,
  Map as MapIcon,
  MessageSquareWarning,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PlayCircle,
  Radio,
  ScrollText,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Upload,
  Users,
} from 'lucide-react';
import { useAppStore, type UserRole } from '../store/useAppStore';
import type { PrioritySnapshot } from '../types/api';
import { ToastHost } from '../components/ui/Primitives';

const NAV_SECTIONS = [
  {
    title: 'MAIN MENU',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard },
      { to: '/command-center', label: 'Command Center', icon: Compass },
      { to: '/live-operations', label: 'Live Operations', icon: Radio },
      { to: '/dmas', label: 'DMA Intelligence', icon: Droplets },
      { to: '/leak-detection', label: 'Leak Detection', icon: AlertOctagon },
      { to: '/risk-analytics', label: 'Risk Analytics', icon: BarChart3 },
      { to: '/nrw-analytics', label: 'NRW Analytics', icon: Activity },
      { to: '/citizen-reports', label: 'Citizen Reports', icon: MessageSquareWarning },
      { to: '/geographic-intelligence', label: 'Geographic Intelligence', icon: MapIcon },
      { to: '/crews', label: 'Crew Management', icon: Users },
      { to: '/work-orders', label: 'Work Orders', icon: ClipboardList },
      { to: '/cases', label: 'Case Management', icon: Briefcase },
    ],
  },
  {
    title: 'INTELLIGENCE',
    items: [
      { to: '/intelligence/hub', label: 'AI Intelligence Hub', icon: Brain },
      { to: '/intelligence/fusion', label: 'Signal Fusion', icon: GitMerge },
      { to: '/intelligence/anomalies', label: 'Anomaly Detection', icon: ShieldAlert },
      { to: '/intelligence/explanations', label: 'Decision Explanations', icon: Sparkles },
      { to: '/intelligence/performance', label: 'Model Performance', icon: Cpu },
    ],
  },
  {
    title: 'DATA MANAGEMENT',
    items: [
      { to: '/data/sources', label: 'Data Sources', icon: Database },
      { to: '/data/ingestion', label: 'Data Ingestion', icon: Upload },
      { to: '/data/quality', label: 'Data Quality', icon: CheckCircle2 },
      { to: '/data/scenarios', label: 'Scenario Replay', icon: PlayCircle },
      { to: '/data/explorer', label: 'Data Explorer', icon: FileSearch },
    ],
  },
  {
    title: 'SYSTEM',
    items: [
      { to: '/system/monitoring', label: 'Monitoring & Observability', icon: SlidersHorizontal },
      { to: '/system/health', label: 'API Health', icon: HeartPulse },
      { to: '/system/audit', label: 'Audit Logs', icon: ScrollText },
      { to: '/system/settings', label: 'Settings', icon: Settings },
    ],
  },
];

const ROLES: UserRole[] = [
  'Control Room Coordinator',
  'NRW Analyst',
  'Field Crew Lead',
  'Administrator',
  'Read-only Observer',
];

export function CommandLayout({
  snapshot,
  children,
}: {
  snapshot?: PrioritySnapshot;
  children: ReactNode;
}) {
  const {
    theme,
    toggleTheme,
    sidebarCollapsed,
    toggleSidebar,
    userRole,
    setUserRole,
    liveEvents,
  } = useAppStore();
  const [clock, setClock] = useState(() => new Date());
  const [showNotifications, setShowNotifications] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 15000);
    return () => clearInterval(id);
  }, []);

  const degradedWarnings: string[] = [];
  if (snapshot?.degraded_db_readonly) {
    degradedWarnings.push('DATABASE OUTAGE MODE: Serving cached priority snapshot (read-only).');
  }
  if (snapshot?.resilience.fusionFallbackMode) {
    degradedWarnings.push('FUSION FALLBACK MODE: Deterministic fallback ranking active; manual review required.');
  }
  if (snapshot?.resilience.disabledRoles.length) {
    degradedWarnings.push(`ROLE DEGRADED: ${snapshot.resilience.disabledRoles.join(', ')} unavailable.`);
  }
  if (snapshot && snapshot.summary.degraded_dmas > 0) {
    degradedWarnings.push(`${snapshot.summary.degraded_dmas} DMA(s) have stale/offline pressure telemetry.`);
  }

  return (
    <div className="min-h-screen flex">
      {/* Sidebar */}
      <aside
        className={`aqua-card border-y-0 border-l-0 shrink-0 flex flex-col transition-all duration-200 ${
          sidebarCollapsed ? 'w-[70px]' : 'w-64'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-blue-500/20">
          <div className="flex items-center gap-2.5 overflow-hidden">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-500 to-cyan-400 flex items-center justify-center text-white font-bold shrink-0 shadow-lg shadow-blue-500/30">
              <Droplets className="w-4 h-4" />
            </div>
            {!sidebarCollapsed && (
              <div className="truncate">
                <div className="text-sm font-extrabold tracking-wide">AQUASENSE</div>
                <div className="text-[10px] text-cyan-400 font-medium truncate">See the Signals. Protect Every Drop.</div>
              </div>
            )}
          </div>
          <button
            onClick={toggleSidebar}
            className="p-1.5 rounded-lg hover:bg-blue-500/15 text-slate-400"
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-2.5 space-y-4">
          {NAV_SECTIONS.map((sec) => (
            <div key={sec.title}>
              {!sidebarCollapsed && (
                <div className="px-2.5 mb-1.5 text-[10px] font-bold tracking-wider text-slate-500">
                  {sec.title}
                </div>
              )}
              <div className="space-y-0.5">
                {sec.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      title={item.label}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                          isActive
                            ? 'bg-blue-600/20 text-blue-400 border border-blue-500/35'
                            : 'text-slate-400 hover:text-slate-100 hover:bg-blue-500/10'
                        }`
                      }
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 aqua-card border-x-0 border-t-0 px-5 flex items-center justify-between gap-3 sticky top-0 z-30 backdrop-blur-md">
          <div className="flex items-center gap-3 min-w-0">
            <div className="hidden md:block">
              <div className="text-xs font-semibold truncate">
                Welcome, {userRole} — Dhaka Utility Operations
              </div>
              <div className="text-[11px] text-slate-400">
                UTC {clock.toISOString().slice(11, 16)} • Eval Window {snapshot?.eval_ts ?? '--'} • Last Sync{' '}
                {snapshot ? new Date(snapshot.last_sync_at).toLocaleTimeString() : '--'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                snapshot?.global_ingest_status === 'ok' && !snapshot?.degraded_db_readonly
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35'
                  : 'bg-amber-500/15 text-amber-400 border-amber-500/35'
              }`}
            >
              STATUS: {(snapshot?.global_ingest_status ?? 'OK').toUpperCase()}
              {snapshot?.active_scenarios.length ? ` • SCENARIO ${snapshot.active_scenarios.join('+')}` : ''}
            </span>

            <select
              value={userRole}
              onChange={(e) => setUserRole(e.target.value as UserRole)}
              className="aqua-elevated rounded-lg px-2.5 py-1.5 text-xs font-medium outline-none"
              title="Active operator role (RBAC)"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>

            <div className="relative">
              <button
                onClick={() => setShowNotifications((s) => !s)}
                className="p-2 rounded-lg aqua-elevated hover:border-blue-500/40 relative"
                title="Notification Center"
              >
                <Bell className="w-4 h-4" />
                {liveEvents.length > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-cyan-500 text-[10px] font-bold text-slate-950 flex items-center justify-center">
                    {Math.min(9, liveEvents.length)}
                  </span>
                )}
              </button>
              {showNotifications && (
                <div className="absolute right-0 mt-2 w-80 aqua-card rounded-xl shadow-2xl p-3 z-50">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold">Live Notifications</span>
                    <button
                      onClick={() => setShowNotifications(false)}
                      className="text-[11px] text-slate-400 hover:text-white"
                    >
                      Close
                    </button>
                  </div>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {liveEvents.length === 0 ? (
                      <p className="text-xs text-slate-400">Connected to SSE stream. Waiting for new events.</p>
                    ) : (
                      liveEvents.slice(0, 10).map((ev, i) => (
                        <div key={i} className="text-[11px] p-2 rounded-lg aqua-elevated">
                          <div className="font-semibold text-cyan-400">{ev.type}</div>
                          <div className="text-slate-300 mt-0.5">{ev.summary}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={toggleTheme}
              className="p-2 rounded-lg aqua-elevated hover:border-blue-500/40"
              title="Toggle Dark / Light Theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-blue-600" />}
            </button>
          </div>
        </header>

        {degradedWarnings.length > 0 && (
          <div className="px-5 py-2 bg-amber-500/15 border-b border-amber-500/35 text-amber-300 text-xs font-semibold flex flex-wrap items-center gap-3">
            {degradedWarnings.map((w, i) => (
              <span key={i}>⚠ {w}</span>
            ))}
          </div>
        )}

        <main className="flex-1 p-5 overflow-x-hidden">{children}</main>
      </div>
      <ToastHost />
    </div>
  );
}
