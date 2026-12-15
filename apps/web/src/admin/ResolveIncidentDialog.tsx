import {
  INCIDENT_LIMITS,
  incidentResponseSchema,
  resolveIncidentRequestSchema,
  type IncidentDetailDto,
} from '@bayview/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleAlert } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Dialog } from '../components/Dialog.js';
import { TextAreaField } from '../components/Field.js';
import { useNow } from '../hooks/useNow.js';
import { api } from '../lib/api.js';
import { formatDuration } from '../lib/format.js';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../lib/form.js';
import { queryKeys } from '../lib/queryKeys.js';

/** US-14: resolve with a required root cause (design: Admin-Resolve-Dialog). */
export function ResolveIncidentDialog({
  incident,
  onClose,
}: {
  incident: IncidentDetailDto;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [rootCause, setRootCause] = useState('');
  const [publicMessage, setPublicMessage] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const now = useNow(30_000);

  const resolve = useMutation({
    mutationFn: (body: unknown) =>
      api.post(`/api/incidents/${incident.id}/resolve`, body, incidentResponseSchema),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.incident(incident.id), data);
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidents });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      onClose();
    },
    onError: (err) => setErrors(apiFieldErrors(err)),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = resolveIncidentRequestSchema.safeParse({ rootCause, publicMessage });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    resolve.mutate(parsed.data);
  };

  const length = rootCause.trim().length;
  const enough = length >= INCIDENT_LIMITS.rootCauseMin;
  const services = incident.services.map((s) => s.name).join(', ');
  const counter = `${length} · minimum ${INCIDENT_LIMITS.rootCauseMin}${enough ? ' ✓' : ''}`;

  return (
    <Dialog
      title={`Resolve “${incident.title}”`}
      onClose={onClose}
      onSubmit={onSubmit}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-p" type="submit" disabled={resolve.isPending}>
            {resolve.isPending ? 'Resolving…' : 'Resolve incident'}
          </button>
        </>
      }
    >
      {incident.status !== 'MONITORING' && (
        <div className="callout k-a" role="note">
          <span className="text-tx">
            {services} {incident.services.length === 1 ? 'is' : 'are'} not in Monitoring yet. Make
            sure the problem is really fixed before resolving.
          </span>
        </div>
      )}
      {resolve.isError && !Object.keys(apiFieldErrors(resolve.error)).length && (
        <div className="callout k-r" role="alert">
          <CircleAlert className="ic" aria-hidden="true" />
          {errorMessage(resolve.error)}
        </div>
      )}
      <TextAreaField
        label="Root cause (internal, required)"
        rows={4}
        value={rootCause}
        onChange={(e) => setRootCause(e.target.value)}
        errors={errors.rootCause}
        maxLength={INCIDENT_LIMITS.message}
        hint={`Why it happened and what fixed it. Staff only. ${counter}`}
      />
      <TextAreaField
        label="Public closing message (optional)"
        rows={2}
        value={publicMessage}
        onChange={(e) => setPublicMessage(e.target.value)}
        errors={errors.publicMessage}
        maxLength={INCIDENT_LIMITS.message}
        hint="Posted to the status page and Discord. Left blank: “This incident has been resolved.”"
      />
      <dl className="kv rounded-lg bg-sf2 px-3 py-2.5 text-[12.5px]">
        <dt>MTTR</dt>
        <dd className="mono">{formatDuration(now - Date.parse(incident.startedAt))}</dd>
        <dt>After resolving</dt>
        <dd>Read-only except internal notes</dd>
      </dl>
    </Dialog>
  );
}
