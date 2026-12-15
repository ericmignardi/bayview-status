import { CircleAlert } from 'lucide-react';
import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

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

interface FieldShellProps {
  label: string;
  errors?: readonly string[] | undefined;
  hint?: string | undefined;
  /** Renders the control, given its id and ARIA wiring. */
  children: (wiring: {
    id: string;
    'aria-invalid': true | undefined;
    'aria-describedby': string | undefined;
    invalid: boolean;
  }) => ReactNode;
}

/** Label + control + inline error + hint, for controls other than <input>. */
function FieldShell({ label, errors, hint, children }: FieldShellProps) {
  const id = useId();
  const errorId = `${id}-err`;
  const hintId = `${id}-hint`;
  const invalid = Boolean(errors?.length);
  const describedBy = [invalid && errorId, hint && hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({
        id,
        'aria-invalid': invalid || undefined,
        'aria-describedby': describedBy,
        invalid,
      })}
      {invalid && (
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

interface SelectFieldProps extends Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'id' | 'className'
> {
  label: string;
  errors?: readonly string[] | undefined;
  hint?: string;
}

export function SelectField({ label, errors, hint, children, ...select }: SelectFieldProps) {
  return (
    <FieldShell label={label} errors={errors} hint={hint}>
      {({ invalid, ...wiring }) => (
        <select className={`inp${invalid ? ' bad' : ''}`} {...wiring} {...select}>
          {children}
        </select>
      )}
    </FieldShell>
  );
}

interface TextAreaFieldProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'id' | 'className'
> {
  label: string;
  errors?: readonly string[] | undefined;
  hint?: string;
  mono?: boolean;
}

export function TextAreaField({ label, errors, hint, mono, ...textarea }: TextAreaFieldProps) {
  return (
    <FieldShell label={label} errors={errors} hint={hint}>
      {({ invalid, ...wiring }) => (
        <textarea
          className={['inp', mono && 'mono', invalid && 'bad'].filter(Boolean).join(' ')}
          {...wiring}
          {...textarea}
        />
      )}
    </FieldShell>
  );
}

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Visible label text, shown next to the switch. */
  label: string;
  /** Accessible name when it differs from the visible label (e.g. names the row). */
  ariaLabel?: string;
  disabled?: boolean;
}

/** An on/off switch (design: .sw): a button with role="switch", operable with Space/Enter. */
export function Switch({ checked, onChange, label, ariaLabel, disabled }: SwitchProps) {
  const id = useId();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        className="sw"
        type="button"
        role="switch"
        aria-checked={checked}
        {...(ariaLabel ? { 'aria-label': ariaLabel } : { 'aria-labelledby': id })}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      />
      <span id={id} className="text-[13px]">
        {label}
      </span>
    </span>
  );
}
