import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { CommandLayout } from './layouts/CommandLayout';
import { apiFetch, subscribeEvents } from './services/api';
import { useAppStore } from './store/useAppStore';
import type { PrioritySnapshot } from './types/api';
import { OverviewPage } from './pages/OverviewPage';
import { CommandCenterPage } from './pages/CommandCenterPage';
import { LiveOperationsPage } from './pages/LiveOperationsPage';
import { DmaDetailsPage, DmaDirectoryPage } from './pages/DmaPages';
import { LeakDetectionPage, NrwAnalyticsPage, RiskAnalyticsPage } from './pages/AnalyticsPages';
import { CitizenReportsPage, CrewManagementPage, GeographicIntelligencePage, WorkOrdersPage } from './pages/OperationsPages';
import { CaseDetailsPage, CaseManagementPage } from './pages/CasePages';
import { AnomalyDetectionPage, DecisionExplanationsPage, IntelligenceHubPage, ModelPerformancePage, SignalFusionPage } from './pages/IntelligencePages';
import { DataExplorerPage, DataIngestionPage, DataQualityPage, DataSourcesPage, ScenarioReplayPage } from './pages/DataPages';
import { ApiHealthPage, AuditLogsPage, MonitoringPage, SettingsPage } from './pages/SystemPages';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 4000, retry: 1 },
  },
});

function AppShell() {
  const qc = useQueryClient();
  const { pushLiveEvent, pushToast } = useAppStore();

  const { data: snapshot } = useQuery({
    queryKey: ['priorities-snapshot'],
    queryFn: () => apiFetch<PrioritySnapshot>('/api/priorities'),
    refetchInterval: 15000,
  });

  useEffect(() => {
    const unsub = subscribeEvents((type, data) => {
      pushLiveEvent(type, typeof data === 'string' ? data : JSON.stringify(data));
      if (type !== 'connected') {
        qc.invalidateQueries();
        if (type === 'scenario_replayed') {
          pushToast({ title: 'Live Update', description: 'Scenario state updated via SSE', tone: 'info' });
        }
      }
    });
    return unsub;
  }, [qc, pushLiveEvent, pushToast]);

  return (
    <CommandLayout snapshot={snapshot}>
      <Routes>
        <Route path="/" element={<OverviewPage snapshot={snapshot} />} />
        <Route path="/command-center" element={<CommandCenterPage snapshot={snapshot} />} />
        <Route path="/live-operations" element={<LiveOperationsPage snapshot={snapshot} />} />
        <Route path="/dmas" element={<DmaDirectoryPage snapshot={snapshot} />} />
        <Route path="/dmas/:id" element={<DmaDetailsPage />} />
        <Route path="/leak-detection" element={<LeakDetectionPage snapshot={snapshot} />} />
        <Route path="/risk-analytics" element={<RiskAnalyticsPage snapshot={snapshot} />} />
        <Route path="/nrw-analytics" element={<NrwAnalyticsPage snapshot={snapshot} />} />
        <Route path="/citizen-reports" element={<CitizenReportsPage snapshot={snapshot} />} />
        <Route path="/geographic-intelligence" element={<GeographicIntelligencePage snapshot={snapshot} />} />
        <Route path="/crews" element={<CrewManagementPage snapshot={snapshot} />} />
        <Route path="/work-orders" element={<WorkOrdersPage />} />
        <Route path="/cases" element={<CaseManagementPage snapshot={snapshot} />} />
        <Route path="/cases/:id" element={<CaseDetailsPage />} />
        <Route path="/intelligence/hub" element={<IntelligenceHubPage snapshot={snapshot} />} />
        <Route path="/intelligence/fusion" element={<SignalFusionPage snapshot={snapshot} />} />
        <Route path="/intelligence/anomalies" element={<AnomalyDetectionPage snapshot={snapshot} />} />
        <Route path="/intelligence/explanations" element={<DecisionExplanationsPage snapshot={snapshot} />} />
        <Route path="/intelligence/performance" element={<ModelPerformancePage />} />
        <Route path="/data/sources" element={<DataSourcesPage />} />
        <Route path="/data/ingestion" element={<DataIngestionPage />} />
        <Route path="/data/quality" element={<DataQualityPage snapshot={snapshot} />} />
        <Route path="/data/scenarios" element={<ScenarioReplayPage snapshot={snapshot} />} />
        <Route path="/data/explorer" element={<DataExplorerPage />} />
        <Route path="/system/monitoring" element={<MonitoringPage snapshot={snapshot} />} />
        <Route path="/system/health" element={<ApiHealthPage />} />
        <Route path="/system/audit" element={<AuditLogsPage />} />
        <Route path="/system/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </CommandLayout>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppShell />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
