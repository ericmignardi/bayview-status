import {
  INCIDENT_LIMITS,
  createIncidentRequestSchema,
  incidentResponseSchema,
  type IncidentImpact,
} from '@bayview/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleAlert } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Drawer } from '../components/Drawer.js';
import { Field, TextAreaField } from '../components/Field.js';
import { api } from '../lib/api.js';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../lib/form.js';
import { queryKeys } from '../lib/queryKeys.js';
import { useServices } from './Services.js';

/** US-15: open an incident by hand, for problems checks can't see (design: Admin-New-Incident). */
export function NewIncidentDrawer({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const groups = useServices();
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [impact, setImpact] = useState<IncidentImpact>('MINOR');
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});

  const create = useMutation({
    mutationFn: (body: unknown) => api.post('/api/incidents', body, incidentResponseSchema),
    onSuccess: ({ incident }) => {
      queryClient.setQueryData(queryKeys.incident(incident.id), { incident });
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidents });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      onClose();
      void navigate(`/admin/incidents/${incident.id}`);
    },
    onError: (err) => setErrors(apiFieldErrors(err)),
  });

  const toggle = (id: string, on: boolean) =>
    setServiceIds((prev) => (on ? [...prev, id] : prev.filter((x) => x !== id)));

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const body = { serviceIds, title, impact, message };
    const parsed = createIncidentRequestSchema.safeParse(body);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    create.mutate(parsed.data);
  };

  const serviceErrors = errors.serviceIds;
  return (
    <Drawer
      title="New incident"
      onClose={onClose}
      onSubmit={onSubmit}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-p" type="submit" disabled={create.isPending}>
            {create.isPending ? 'Opening…' : 'Open incident'}
          </button>
        </>
      }
    >
      <p className="tx2 text-[13px]">
        For problems checks can&apos;t see. Opening it doesn&apos;t change any monitor&apos;s
        status.
      </p>
      {create.isError && !Object.keys(apiFieldErrors(create.error)).length && (
        <div className="callout k-r" role="alert">
          <CircleAlert className="ic" aria-hidden="true" />
          {errorMessage(create.error)}
        </div>
      )}

      <fieldset
        className="m-0 flex flex-col gap-1.5 border-0 p-0"
        aria-describedby={serviceErrors ? 'svc-err' : 'svc-hint'}
      >
        <legend className="lbl mb-1.5">Affected services</legend>
        {groups.isPending && <p className="muted">Loading services…</p>}
        <div className="flex max-h-56 flex-col gap-2 overflow-y-auto rounded-md border border-bd2 p-2.5">
          {groups.data?.map((g) =>
            g.services.length === 0 ? null : (
              <div key={g.id} className="flex flex-col gap-1">
                <p className="sec-l">{g.name}</p>
                {g.services.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-[13px]">
                    <input
                      type="checkbox"
                      checked={serviceIds.includes(s.id)}
                      onChange={(e) => toggle(s.id, e.target.checked)}
                    />
                    {s.name}
                    {!s.isPublic && <span className="muted text-xs">(hidden)</span>}
                  </label>
                ))}
              </div>
            ),
          )}
        </div>
        {serviceErrors ? (
          <p className="err" id="svc-err">
            <CircleAlert className="ic" aria-hidden="true" />
            {serviceErrors.join(' ')}
          </p>
        ) : (
          <p className="hint" id="svc-hint">
            Pick one or more.
          </p>
        )}
      </fieldset>

      <Field
        label="Title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        errors={errors.title}
        hint="Shown on the status page. Keep it plain."
        maxLength={INCIDENT_LIMITS.title}
        placeholder="Printers on the shop floor not printing"
      />

      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="lbl mb-1.5">Impact</legend>
        <div className="seg-ctl" role="radiogroup" aria-label="Impact">
          {(['MINOR', 'MAJOR'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={impact === value}
              onClick={() => setImpact(value)}
            >
              {value === 'MINOR' ? 'Minor' : 'Major'}
            </button>
          ))}
        </div>
        <p className="hint">Major means the service is unusable for most people.</p>
      </fieldset>

      <TextAreaField
        label="First public update"
        rows={4}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        errors={errors.message}
        maxLength={INCIDENT_LIMITS.message}
        hint={`Appears on the status page and in Discord. ${message.length.toLocaleString('en-CA')} / ${INCIDENT_LIMITS.message.toLocaleString('en-CA')}`}
      />
    </Drawer>
  );
}
