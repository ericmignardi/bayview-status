import {
  MONITOR_LIMITS,
  monitorRequestSchema,
  monitorResponseSchema,
  testMonitorRequestSchema,
  testMonitorResponseSchema,
  type MonitorDto,
  type MonitorType,
  type ServiceGroupDto,
  type TestMonitorResponse,
} from '@bayview/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, CircleX, FlaskConical, LoaderCircle } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Field, SelectField, Switch } from '../components/Field.js';
import { MONITOR_TYPE_LABEL } from '../components/StatusBadge.js';
import { useDemoMode } from '../hooks/useAppConfig.js';
import { useNow } from '../hooks/useNow.js';
import { api } from '../lib/api.js';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../lib/form.js';
import { formatLatency, formatLogTime } from '../lib/format.js';
import { queryKeys } from '../lib/queryKeys.js';
import { PageHeader } from './AdminLayout.js';
import {
  DEFAULT_DRAFTS,
  TYPE_HEADING,
  TypeFields,
  configToDraft,
  draftToConfig,
  type ConfigDraft,
} from './monitorTypeFields.js';
import { useServices } from './Services.js';

const REAL_TYPES: MonitorType[] = ['HTTP', 'TCP', 'DNS', 'LDAP', 'PING'];

export function useMonitor(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.monitor(id ?? ''),
    queryFn: () =>
      api.get(`/api/monitors/${id ?? ''}`, monitorResponseSchema).then((r) => r.monitor),
    enabled: Boolean(id),
  });
}

/** /admin/monitors/new and /admin/monitors/:id/edit (US-03, US-04). Admin only. */
export function MonitorFormPage() {
  const { id } = useParams();
  const monitor = useMonitor(id);
  const services = useServices();

  const loading = services.isPending || (id !== undefined && monitor.isPending);
  const error = services.error ?? monitor.error;
  return (
    <>
      <PageHeader title={id ? 'Edit monitor' : 'Add monitor'} />
      <div className="content">
        {loading && <p className="muted">Loading…</p>}
        {error && (
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            {errorMessage(error)}
          </div>
        )}
        {!loading && !error && services.data && (
          <MonitorForm key={id ?? 'new'} monitor={monitor.data ?? null} groups={services.data} />
        )}
      </div>
    </>
  );
}

interface FormState {
  name: string;
  serviceId: string;
  enabled: boolean;
  type: MonitorType;
  intervalSec: string;
  timeoutSec: string;
  failureThreshold: string;
  recoveryThreshold: string;
  bindPassword: string;
  /** One draft per type, so switching type and back doesn't lose what was typed. */
  drafts: Record<MonitorType, ConfigDraft>;
}

function initialState(monitor: MonitorDto | null, groups: ServiceGroupDto[]): FormState {
  const drafts = { ...DEFAULT_DRAFTS };
  if (monitor) drafts[monitor.type] = configToDraft(monitor.type, monitor.config);
  return {
    name: monitor?.name ?? '',
    serviceId: monitor?.serviceId ?? groups.flatMap((g) => g.services)[0]?.id ?? '',
    enabled: monitor?.enabled ?? true,
    type: monitor?.type ?? 'HTTP',
    intervalSec: String(monitor?.intervalSec ?? MONITOR_LIMITS.intervalSec.default),
    timeoutSec: String(monitor?.timeoutSec ?? MONITOR_LIMITS.timeoutSec.default),
    failureThreshold: String(monitor?.failureThreshold ?? MONITOR_LIMITS.threshold.default),
    recoveryThreshold: String(monitor?.recoveryThreshold ?? MONITOR_LIMITS.threshold.default),
    bindPassword: '',
    drafts,
  };
}

function MonitorForm({
  monitor,
  groups,
}: {
  monitor: MonitorDto | null;
  groups: ServiceGroupDto[];
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(() => initialState(monitor, groups));
  const [errors, setErrors] = useState<FieldErrors>({});
  const patch = (changes: Partial<FormState>) => setForm((f) => ({ ...f, ...changes }));

  // A saved password only counts if the monitor is (still) LDAP.
  const hasSavedSecret = monitor?.type === 'LDAP' && monitor.hasSecret;
  // Simulated monitors can be created in demo mode only (the API enforces it too); a
  // simulated monitor that already exists keeps its type in the list.
  const demoMode = useDemoMode();
  const types: MonitorType[] =
    demoMode || monitor?.type === 'SIMULATED' ? [...REAL_TYPES, 'SIMULATED'] : REAL_TYPES;
  const config = draftToConfig(form.type, form.drafts[form.type]);

  function needsPassword(): FieldErrors {
    return form.type === 'LDAP' && !form.bindPassword && !hasSavedSecret
      ? { bindPassword: ['Enter the bind password'] }
      : {};
  }

  const save = useMutation({
    mutationFn: (body: unknown) =>
      monitor
        ? api.put(`/api/monitors/${monitor.id}`, body, monitorResponseSchema)
        : api.post('/api/monitors', body, monitorResponseSchema),
    onSuccess: ({ monitor: saved }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      void queryClient.invalidateQueries({ queryKey: queryKeys.services });
      queryClient.setQueryData(queryKeys.monitor(saved.id), saved);
      void navigate(`/admin/monitors/${saved.id}`);
    },
    onError: (err) => setErrors({ ...apiFieldErrors(err), _: [errorMessage(err)] }),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const body = {
      name: form.name,
      serviceId: form.serviceId,
      enabled: form.enabled,
      type: form.type,
      intervalSec: form.intervalSec,
      timeoutSec: form.timeoutSec,
      failureThreshold: form.failureThreshold,
      recoveryThreshold: form.recoveryThreshold,
      config,
      ...(form.type === 'LDAP' ? { bindPassword: form.bindPassword } : {}),
    };
    const parsed = monitorRequestSchema.safeParse(body);
    const found = { ...(parsed.success ? {} : zodFieldErrors(parsed.error)), ...needsPassword() };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    save.mutate(body);
  }

  const fieldErrorCount = Object.keys(errors).filter((k) => k !== '_').length;

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        {monitor && (
          <p className="crumb">
            <Link to="/admin">Dashboard</Link>›
            <Link to={`/admin/monitors/${monitor.id}`}>{monitor.name}</Link>
          </p>
        )}
        <div aria-live="polite">
          {fieldErrorCount > 0 && (
            <div className="callout k-r" role="alert">
              <CircleAlert className="ic" aria-hidden="true" />
              {fieldErrorCount} field{fieldErrorCount === 1 ? ' needs' : 's need'} attention.
            </div>
          )}
          {fieldErrorCount === 0 && errors._ && (
            <div className="callout k-r" role="alert">
              <CircleAlert className="ic" aria-hidden="true" />
              {errors._.join(' ')}
            </div>
          )}
        </div>

        <section className="card flex flex-col gap-4 p-5" aria-labelledby="sec-general">
          <h2 className="h2" id="sec-general">
            General
          </h2>
          <Field
            label="Name"
            value={form.name}
            onChange={(e) => patch({ name: e.target.value })}
            errors={errors.name}
            hint="Shown to staff only. Never on the public page."
          />
          <SelectField
            label="Service"
            value={form.serviceId}
            onChange={(e) => patch({ serviceId: e.target.value })}
            errors={errors.serviceId}
            hint="Staff see the service, not this monitor."
          >
            {groups.map((g) => (
              <optgroup key={g.id} label={g.name}>
                {g.services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </SelectField>
          <Switch
            checked={form.enabled}
            onChange={(enabled) => patch({ enabled })}
            label="Enabled · turn off to stop checking without deleting history"
          />
        </section>

        <section className="card flex flex-col gap-4 p-5" aria-labelledby="sec-type">
          <h2 className="h2" id="sec-type">
            Check type
          </h2>
          <div className="seg-ctl self-start" role="group" aria-labelledby="sec-type">
            {types.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={form.type === t}
                onClick={() => patch({ type: t })}
              >
                {MONITOR_TYPE_LABEL[t] === 'Sim' ? 'Simulated' : MONITOR_TYPE_LABEL[t]}
              </button>
            ))}
          </div>
          {errors.type && <p className="err">{errors.type.join(' ')}</p>}
          <p className="hint">
            Changing the type swaps the fields below. Name, service and schedule are kept.
          </p>
        </section>

        <section className="card flex flex-col gap-4 p-5" aria-labelledby="sec-config">
          <div className="flex flex-col gap-1">
            <h2 className="h2" id="sec-config">
              {TYPE_HEADING[form.type].title}
            </h2>
            <p className="hint">{TYPE_HEADING[form.type].blurb}</p>
          </div>
          <TypeFields
            type={form.type}
            draft={form.drafts[form.type]}
            onChange={(draft) => patch({ drafts: { ...form.drafts, [form.type]: draft } })}
            errors={errors}
            bindPassword={form.bindPassword}
            onBindPasswordChange={(bindPassword) => patch({ bindPassword })}
            hasSecret={hasSavedSecret}
          />
        </section>

        <section className="card flex flex-col gap-4 p-5" aria-labelledby="sec-schedule">
          <h2 className="h2" id="sec-schedule">
            Schedule &amp; thresholds
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Check interval (seconds)"
              inputMode="numeric"
              mono
              value={form.intervalSec}
              onChange={(e) => patch({ intervalSec: e.target.value })}
              errors={errors.intervalSec}
              hint="20–3,600 · default 60"
            />
            <Field
              label="Timeout (seconds)"
              inputMode="numeric"
              mono
              value={form.timeoutSec}
              onChange={(e) => patch({ timeoutSec: e.target.value })}
              errors={errors.timeoutSec}
              hint="1–30 · default 10"
            />
            <Field
              label="Failure threshold"
              inputMode="numeric"
              mono
              value={form.failureThreshold}
              onChange={(e) => patch({ failureThreshold: e.target.value })}
              errors={errors.failureThreshold}
              hint="Mark Down after this many failed checks in a row"
            />
            <Field
              label="Recovery threshold"
              inputMode="numeric"
              mono
              value={form.recoveryThreshold}
              onChange={(e) => patch({ recoveryThreshold: e.target.value })}
              errors={errors.recoveryThreshold}
              hint="Mark Up after this many passing checks in a row"
            />
          </div>
        </section>

        <div className="flex justify-end gap-2">
          <Link className="btn" to={monitor ? `/admin/monitors/${monitor.id}` : '/admin'}>
            Cancel
          </Link>
          <button className="btn btn-p" type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : monitor ? 'Save changes' : 'Add monitor'}
          </button>
        </div>
      </form>

      <TestPanel
        build={() => ({
          type: form.type,
          config,
          timeoutSec: form.timeoutSec,
          ...(form.type === 'LDAP' ? { bindPassword: form.bindPassword } : {}),
          ...(monitor ? { monitorId: monitor.id } : {}),
        })}
        timeoutSec={Number(form.timeoutSec) || MONITOR_LIMITS.timeoutSec.default}
        onInvalid={(found) => setErrors({ ...found, ...needsPassword() })}
        precheck={needsPassword}
      />
    </div>
  );
}

/** US-04 "Test now": runs the check once on the server; nothing is saved. */
function TestPanel({
  build,
  timeoutSec,
  onInvalid,
  precheck,
}: {
  build: () => unknown;
  timeoutSec: number;
  onInvalid: (errors: FieldErrors) => void;
  precheck: () => FieldErrors;
}) {
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [testedAt, setTestedAt] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (body: unknown) => api.post('/api/monitors/test', body, testMonitorResponseSchema),
    onSuccess: () => setTestedAt(new Date().toISOString()),
    onError: (err) => {
      onInvalid(apiFieldErrors(err));
      setProblem(errorMessage(err));
    },
    onSettled: () => setStartedAt(null),
  });
  const now = useNow(100);

  function start() {
    setProblem(null);
    const body = build();
    const parsed = testMonitorRequestSchema.safeParse(body);
    const found = { ...(parsed.success ? {} : zodFieldErrors(parsed.error)), ...precheck() };
    if (Object.keys(found).length > 0) {
      onInvalid(found);
      setProblem('Fix the highlighted fields first.');
      return;
    }
    setStartedAt(Date.now());
    run.mutate(body);
  }

  const result = run.isPending ? undefined : run.data;
  return (
    <section className="card flex flex-col gap-3 p-5 xl:sticky xl:top-4" aria-labelledby="sec-test">
      <h2 className="h2" id="sec-test">
        Test now
      </h2>
      <p className="hint">
        Runs this check once from the server with the values on the left. Nothing is saved and no
        status changes.
      </p>
      <button className="btn self-start" type="button" onClick={start} disabled={run.isPending}>
        {run.isPending ? (
          <LoaderCircle className="ic animate-spin motion-reduce:animate-none" aria-hidden="true" />
        ) : (
          <FlaskConical className="ic" aria-hidden="true" />
        )}
        {run.isPending ? 'Testing…' : 'Test now'}
      </button>
      <div aria-live="polite" className="flex flex-col gap-3">
        {run.isPending && startedAt !== null && (
          <p className="tx2 mono text-xs">
            Testing… {((now - startedAt) / 1000).toFixed(1)} s / {timeoutSec} s
          </p>
        )}
        {problem && !run.isPending && (
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            {problem}
          </div>
        )}
        {result && !problem && <TestResult result={result} testedAt={testedAt} />}
      </div>
    </section>
  );
}

function TestResult({
  result,
  testedAt,
}: {
  result: TestMonitorResponse;
  testedAt: string | null;
}) {
  const Icon = result.ok ? CircleCheck : CircleX;
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <span className={`bdg bdg-lg ${result.ok ? 'k-g' : 'k-r'}`}>
          <Icon className="ic" aria-hidden="true" />
          {result.ok ? 'Passed' : 'Failed'}
        </span>
        <span className="mono tx2">{formatLatency(result.latencyMs)}</span>
      </div>
      <p
        className="mono break-words text-[13px]"
        style={{ color: result.ok ? 'var(--tx)' : 'var(--r)' }}
      >
        {result.message}
      </p>
      <DetailsList details={result.details} />
      {testedAt && <p className="hint">Tested {formatLogTime(testedAt)} · nothing was saved</p>}
    </div>
  );
}

const words = (key: string) =>
  key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

function show(value: unknown): string {
  if (Array.isArray(value)) return value.map(show).join(', ');
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Driver details (resolved records, LDAP stage, certificate) as a key/value list. */
export function DetailsList({ details }: { details: Record<string, unknown> }) {
  const now = useNow(60_000);
  const entries = Object.entries(details).filter(([, v]) => v !== undefined && v !== null);
  if (entries.length === 0) return null;
  return (
    <dl className="kv">
      {entries.flatMap(([key, value]) => {
        if (key === 'tls' && value && typeof value === 'object') {
          const tls = value as Record<string, unknown>;
          const validTo = typeof tls.validTo === 'string' ? tls.validTo : null;
          const days = validTo ? Math.floor((Date.parse(validTo) - now) / 86_400_000) : null;
          return [
            ['Subject', tls.subject],
            ['Issuer', tls.issuer],
            [
              'Expires',
              validTo
                ? `${new Date(validTo).toLocaleDateString('en-CA', { timeZone: 'America/Toronto', dateStyle: 'medium' })} (${days} days)`
                : null,
            ],
          ]
            .filter(([, v]) => v !== null && v !== undefined)
            .map(([k, v]) => (
              <div key={String(k)} className="contents">
                <dt>{String(k)}</dt>
                <dd className="mono break-words">{show(v)}</dd>
              </div>
            ));
        }
        return [
          <div key={key} className="contents">
            <dt>{words(key)}</dt>
            <dd className="mono break-words">{show(value)}</dd>
          </div>,
        ];
      })}
    </dl>
  );
}
