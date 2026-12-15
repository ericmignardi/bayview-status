import { CircleAlert } from 'lucide-react';
import { useId, type InputHTMLAttributes } from 'react';

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className'> {
  label: string;
  /** Validation messages for this field (shown under it, linked with aria-describedby). */
  errors?: readonly string[] | undefined;
  hint?: string;
  mono?: boolean;
  /** Mark the field invalid without a message of its own (e.g. wrong email or password). */
  invalid?: boolean;
}

/** Label + input + inline error + hint, wired up for screen readers. */
export function Field({ label, errors, hint, mono, invalid: forced, ...input }: FieldProps) {
  const id = useId();
  const errorId = `${id}-err`;
  const hintId = `${id}-hint`;
  const hasErrors = Boolean(errors?.length);
  const invalid = hasErrors || Boolean(forced);
  const describedBy = [hasErrors && errorId, hint && hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className={['inp', mono && 'mono', invalid && 'bad'].filter(Boolean).join(' ')}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        {...input}
      />
      {hasErrors && (
        <p className="err" id={errorId}>
          <CircleAlert className="ic" aria-hidden="true" />
          {errors?.join(' ')}
        </p>
      )}
      {hint && (
        <p className="hint" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  );
}
