import type { MonitorDto } from '@bayview/shared';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Dialog } from '../components/Dialog.js';
import { Field } from '../components/Field.js';
import { api } from '../lib/api.js';
import { apiFieldErrors, errorMessage } from '../lib/form.js';

/**
 * US-07: deleting needs the monitor's name typed exactly. The server checks it too, so the
 * disabled button is a convenience, not the guard.
 */
export function DeleteMonitorDialog({
  monitor,
  serviceName,
  onClose,
  onDeleted,
}: {
  monitor: MonitorDto;
  serviceName: string | undefined;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [confirmName, setConfirmName] = useState('');
  const matches = confirmName.trim() === monitor.name;
  const remove = useMutation({
    mutationFn: () => api.del(`/api/monitors/${monitor.id}`, { confirmName }),
    onSuccess: onDeleted,
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (matches) remove.mutate();
  }

  const serverErrors = remove.error ? apiFieldErrors(remove.error).confirmName : undefined;
  return (
    <Dialog
      title="Delete monitor?"
      onClose={onClose}
      onSubmit={onSubmit}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-dp" type="submit" disabled={!matches || remove.isPending}>
            {remove.isPending ? 'Deleting…' : 'Delete monitor'}
          </button>
        </>
      }
    >
      <p className="tx2">
        This permanently deletes <strong>{monitor.name}</strong>, its check history and its daily
        uptime rollups.
        {serviceName && ` ${serviceName} will be judged on its other monitors only.`} This
        can&apos;t be undone.
      </p>
      <Field
        label={`Type ${monitor.name} to confirm`}
        value={confirmName}
        onChange={(e) => setConfirmName(e.target.value)}
        autoComplete="off"
        spellCheck={false}
        errors={serverErrors}
        hint={confirmName && !matches ? "Doesn't match yet." : undefined}
      />
      {remove.error && !serverErrors && (
        <div className="callout k-r" role="alert">
          {errorMessage(remove.error)}
        </div>
      )}
    </Dialog>
  );
}
