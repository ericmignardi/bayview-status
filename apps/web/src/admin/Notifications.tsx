import {
  channelListResponseSchema,
  channelResponseSchema,
  createChannelRequestSchema,
  notificationLogResponseSchema,
  testChannelResponseSchema,
  updateChannelRequestSchema,
  type ChannelDto,
  type TestChannelResponse,
} from '@bayview/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, MessageSquare, Plus, Send } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Field, Switch } from '../components/Field.js';
import { api } from '../lib/api.js';
import { formatLogTime, formatFull, formatTime } from '../lib/format.js';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../lib/form.js';
import { queryKeys } from '../lib/queryKeys.js';
import { PageHeader } from './AdminLayout.js';

const WEBHOOK_HINT = 'Encrypted at rest. Never shown again.';

/** US-10: Discord channels and recent deliveries (design: Admin-Notifications). Admin only. */
export function Notifications() {
  const channels = useQuery({
    queryKey: queryKeys.notificationChannels,
    queryFn: () =>
      api.get('/api/notifications/channels', channelListResponseSchema).then((r) => r.channels),
  });
  const [adding, setAdding] = useState(false);
  const list = channels.data ?? [];
  const showNew = adding || (channels.data !== undefined && list.length === 0);

  return (
    <>
      <PageHeader
        title="Notifications"
        actions={
          list.length > 0 && !adding ? (
            <button className="btn" type="button" onClick={() => setAdding(true)}>
              <Plus className="ic" aria-hidden="true" />
              Add Discord channel
            </button>
          ) : undefined
        }
      />
      <div className="content">
        <p className="tx2">
          Alerts go to Discord when an incident opens, on every public update, and when it&apos;s
          resolved. Internal notes are never sent.
        </p>
        {channels.isPending && <p className="muted">Loading channels…</p>}
        {channels.isError && (
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            {errorMessage(channels.error)}
          </div>
        )}
        {list.map((channel) => (
          <ChannelCard key={channel.id} channel={channel} />
        ))}
        {showNew && (
          <ChannelCard
            channel={null}
            onDone={() => setAdding(false)}
            {...(list.length > 0 ? { onCancel: () => setAdding(false) } : {})}
          />
        )}
        <DeliveryLog />
      </div>
    </>
  );
}

/** One channel's settings (or a new one when `channel` is null). */
function ChannelCard({
  channel,
  onDone,
  onCancel,
}: {
  channel: ChannelDto | null;
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(channel?.name ?? '#it-alerts');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [enabled, setEnabled] = useState(channel?.enabled ?? true);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [testResult, setTestResult] = useState<(TestChannelResponse & { at: string }) | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.notificationChannels });
    void queryClient.invalidateQueries({ queryKey: queryKeys.notificationLog });
  };

  const save = useMutation({
    mutationFn: (body: unknown) =>
      channel
        ? api.put(`/api/notifications/channels/${channel.id}`, body, channelResponseSchema)
        : api.post('/api/notifications/channels', body, channelResponseSchema),
    onSuccess: () => {
      setWebhookUrl('');
      setErrors({});
      setNotice({ ok: true, text: 'Saved.' });
      refresh();
      onDone?.();
    },
    onError: (err) => {
      setErrors(apiFieldErrors(err));
      setNotice({ ok: false, text: errorMessage(err) });
    },
  });

  const test = useMutation({
    mutationFn: (id: string) =>
      api.post(`/api/notifications/channels/${id}/test`, {}, testChannelResponseSchema),
    onSuccess: (result) => {
      setTestResult({ ...result, at: new Date().toISOString() });
      refresh();
    },
    onError: (err) =>
      setTestResult({ ok: false, error: errorMessage(err), at: new Date().toISOString() }),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/api/notifications/channels/${id}`),
    onSuccess: refresh,
    onError: (err) => setNotice({ ok: false, text: errorMessage(err) }),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const body = { name, webhookUrl, enabled };
    const parsed = (channel ? updateChannelRequestSchema : createChannelRequestSchema).safeParse(
      body,
    );
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    save.mutate(body);
  };

  const headingId = `ch-${channel?.id ?? 'new'}`;
  return (
    <section
      className="card flex max-w-[760px] flex-col gap-4 px-5 py-4.5"
      aria-labelledby={headingId}
    >
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <div className="flex flex-wrap items-center gap-3">
          <span className="bdg k-ac p-2" aria-hidden="true">
            <MessageSquare className="ic" />
          </span>
          <div>
            <h2 className="h2" id={headingId}>
              {channel ? `Discord · ${channel.name}` : 'Add a Discord channel'}
            </h2>
            <p className="muted text-xs">Incident opened, every public update, and resolved</p>
          </div>
          <span className="ml-auto">
            <Switch
              checked={enabled}
              onChange={setEnabled}
              label={enabled ? 'Enabled' : 'Disabled'}
              ariaLabel={`Send alerts to ${channel?.name ?? 'this channel'}`}
            />
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Channel name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            errors={errors.name}
            maxLength={80}
            required
          />
          <Field
            label="Webhook URL"
            mono
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            errors={errors.webhookUrl}
            placeholder={
              channel ? '•••• saved; leave blank to keep' : 'https://discord.com/api/webhooks/…'
            }
            hint={
              channel
                ? WEBHOOK_HINT
                : `In Discord: channel settings → Integrations → Webhooks. ${WEBHOOK_HINT}`
            }
            autoComplete="off"
            spellCheck={false}
            required={!channel}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {channel && (
            <button
              className="btn"
              type="button"
              disabled={test.isPending}
              onClick={() => test.mutate(channel.id)}
            >
              <Send className="ic" aria-hidden="true" />
              {test.isPending ? 'Sending…' : 'Send test message'}
            </button>
          )}
          <p role="status" aria-live="polite" className="m-0 text-[13px]">
            {testResult &&
              channel &&
              (testResult.ok ? (
                <span className="inline-flex items-center gap-1.5 text-g">
                  <CircleCheck className="ic" aria-hidden="true" />
                  Delivered to {channel.name} at {formatTime(testResult.at)}
                </span>
              ) : null)}
            {notice && <span className={notice.ok ? 'text-g' : 'text-r'}>{notice.text}</span>}
          </p>
          <span className="ml-auto flex gap-2">
            {channel && (
              <button
                className="btn btn-d"
                type="button"
                disabled={remove.isPending}
                onClick={() => remove.mutate(channel.id)}
              >
                Remove
              </button>
            )}
            {onCancel && (
              <button className="btn btn-g" type="button" onClick={onCancel}>
                Cancel
              </button>
            )}
            <button className="btn btn-p" type="submit" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : channel ? 'Save' : 'Add channel'}
            </button>
          </span>
        </div>

        {testResult && !testResult.ok && (
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            <div>
              <strong className="text-tx">Test message failed:</strong>{' '}
              <span className="tx2">{testResult.error}. Check the webhook URL.</span>
            </div>
          </div>
        )}
      </form>
    </section>
  );
}

/** The latest deliveries, newest first (a failed one is followed by its retry). */
function DeliveryLog() {
  const log = useQuery({
    queryKey: queryKeys.notificationLog,
    queryFn: () => api.get('/api/notifications/log?pageSize=25', notificationLogResponseSchema),
  });
  const entries = log.data?.entries ?? [];
  return (
    <section className="card overflow-hidden" aria-labelledby="deliveries">
      <div className="border-b border-bd px-3.5 py-3">
        <h2 className="h2" id="deliveries">
          Recent deliveries
        </h2>
      </div>
      {log.isError && (
        <p className="callout k-r m-3" role="alert">
          {errorMessage(log.error)}
        </p>
      )}
      {log.data && entries.length === 0 ? (
        <p className="muted px-3.5 py-3 text-[13px]">
          Nothing sent yet. Send a test message to check the channel.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="tbl" aria-label="Recent deliveries">
            <thead>
              <tr>
                <th scope="col">Time (ET)</th>
                <th scope="col">Event</th>
                <th scope="col">Channel</th>
                <th scope="col">Incident</th>
                <th scope="col">Result</th>
                <th scope="col">Error</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="mono tx2 text-xs">
                    <time dateTime={e.sentAt} title={formatFull(e.sentAt)}>
                      {formatLogTime(e.sentAt)}
                    </time>
                  </td>
                  <td>
                    <span className="chip">{e.event}</span>
                  </td>
                  <td>{e.channel.name}</td>
                  <td>{e.incident ? e.incident.title : '—'}</td>
                  <td>
                    {e.ok ? (
                      <span className="bdg k-g">
                        <CircleCheck className="ic" aria-hidden="true" />
                        OK
                      </span>
                    ) : (
                      <span className="bdg k-r">
                        <CircleAlert className="ic" aria-hidden="true" />
                        Failed
                      </span>
                    )}
                  </td>
                  <td className="mono text-xs whitespace-normal text-r">{e.error ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
