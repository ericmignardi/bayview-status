import type { MonitorType } from '@bayview/shared';
import { useRef, type ChangeEvent } from 'react';
import { Field, SelectField, Switch, TextAreaField } from '../components/Field.js';
import type { FieldErrors } from '../lib/form.js';

// The per-type part of the monitor form (US-03). Every input edits a string or boolean in
// a draft; `draftToConfig` turns the draft into the shape the shared Zod schema expects.

export type ConfigDraft = Record<string, string | boolean>;

/** Empty drafts for each type, with the PRD defaults filled in. */
export const DEFAULT_DRAFTS: Record<MonitorType, ConfigDraft> = {
  HTTP: {
    url: '',
    method: 'GET',
    expectedStatus: '200-399',
    keyword: '',
    verifyTls: true,
    caCert: '',
  },
  TCP: { host: '', port: '' },
  DNS: { name: '', recordType: 'A', server: '', expected: '' },
  LDAP: {
    url: 'ldaps://',
    bindDn: '',
    searchBase: '',
    searchFilter: '',
    tlsServername: '',
    caCert: '',
  },
  PING: { host: '' },
  SIMULATED: { failureProbability: '0', forcedOutage: false },
};

/** A saved config (from the API) as a form draft: numbers become strings. */
export function configToDraft(type: MonitorType, config: Record<string, unknown>): ConfigDraft {
  const draft: ConfigDraft = { ...DEFAULT_DRAFTS[type] };
  for (const [key, value] of Object.entries(config)) {
    if (typeof value === 'boolean' || typeof value === 'string') draft[key] = value;
    else if (typeof value === 'number') draft[key] = String(value);
  }
  return draft;
}

/**
 * A draft as the API expects it: blank optional fields are left out (the schemas treat a
 * missing value as "not set", but reject an empty string), and numbers are numbers.
 */
export function draftToConfig(type: MonitorType, draft: ConfigDraft): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(draft)) {
    if (typeof value === 'string' && value.trim() === '') continue;
    config[key] = value;
  }
  if (type === 'SIMULATED' && typeof config.failureProbability === 'string') {
    config.failureProbability = Number(config.failureProbability);
  }
  return config;
}

interface TypeFieldsProps {
  type: MonitorType;
  draft: ConfigDraft;
  onChange: (draft: ConfigDraft) => void;
  /** Keys like "config.url" and "bindPassword". */
  errors: FieldErrors;
  bindPassword: string;
  onBindPasswordChange: (value: string) => void;
  /** A bind password is already saved for this monitor. */
  hasSecret: boolean;
}

export const TYPE_HEADING: Record<MonitorType, { title: string; blurb: string }> = {
  HTTP: {
    title: 'HTTP(S) settings',
    blurb: 'Requests a URL and checks the status code and, optionally, the page text.',
  },
  TCP: { title: 'TCP settings', blurb: 'Opens a connection to a port, then closes it.' },
  DNS: { title: 'DNS settings', blurb: 'Asks a specific DNS server for a record.' },
  LDAP: {
    title: 'LDAP(S) settings',
    blurb: 'Binds with a service account, optionally searches, and reads the certificate.',
  },
  PING: {
    title: 'Ping settings',
    blurb: 'Sends ICMP echo requests. TCP is more reliable where ICMP is blocked.',
  },
  SIMULATED: {
    title: 'Simulated settings · demo mode only',
    blurb: 'No network: fails at random or while an outage is forced.',
  },
};

export function TypeFields({
  type,
  draft,
  onChange,
  errors,
  bindPassword,
  onBindPasswordChange,
  hasSecret,
}: TypeFieldsProps) {
  const str = (key: string) => (typeof draft[key] === 'string' ? draft[key] : '');
  const bool = (key: string) => draft[key] === true;
  const set =
    (key: string) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      onChange({ ...draft, [key]: e.target.value });
  const err = (key: string) => errors[`config.${key}`];

  switch (type) {
    case 'HTTP':
      return (
        <>
          <Field
            label="URL"
            mono
            value={str('url')}
            onChange={set('url')}
            errors={err('url')}
            placeholder="https://helpdesk.bayview.internal/login"
          />
          <div className="field">
            <span className="lbl" id="http-method">
              Method
            </span>
            <div className="seg-ctl self-start" role="group" aria-labelledby="http-method">
              {(['GET', 'HEAD'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={str('method') === m}
                  onClick={() => onChange({ ...draft, method: m })}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <Field
            label="Expected status codes"
            mono
            value={str('expectedStatus')}
            onChange={set('expectedStatus')}
            errors={err('expectedStatus')}
            hint="Ranges and lists, e.g. 200-299, 302"
          />
          <Field
            label="Keyword in response (optional)"
            value={str('keyword')}
            onChange={set('keyword')}
            errors={err('keyword')}
            hint={
              str('method') === 'HEAD'
                ? 'Ignored for HEAD requests (no body).'
                : 'Fails if the page body doesn’t contain it.'
            }
          />
          <Switch
            checked={bool('verifyTls')}
            onChange={(verifyTls) => onChange({ ...draft, verifyTls })}
            label="Verify TLS certificate"
          />
          <CaCertField
            value={str('caCert')}
            onChange={(caCert) => onChange({ ...draft, caCert })}
            errors={err('caCert')}
          />
        </>
      );
    case 'TCP':
      return (
        <div className="grid grid-cols-[1fr_8rem] gap-3">
          <Field
            label="Host"
            mono
            value={str('host')}
            onChange={set('host')}
            errors={err('host')}
            placeholder="dc01.bayview.internal"
          />
          <Field
            label="Port"
            mono
            inputMode="numeric"
            value={str('port')}
            onChange={set('port')}
            errors={err('port')}
            hint="1–65535"
          />
        </div>
      );
    case 'DNS':
      return (
        <>
          <div className="grid grid-cols-[1fr_8rem] gap-3">
            <Field
              label="Record name"
              mono
              value={str('name')}
              onChange={set('name')}
              errors={err('name')}
              placeholder="dc01.bayview.internal"
            />
            <SelectField
              label="Record type"
              value={str('recordType')}
              onChange={set('recordType')}
              errors={err('recordType')}
            >
              {['A', 'AAAA', 'CNAME', 'MX', 'SRV', 'TXT'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </SelectField>
          </div>
          <Field
            label="DNS server"
            mono
            value={str('server')}
            onChange={set('server')}
            errors={err('server')}
            hint="IP address of the server to ask"
            placeholder="10.10.10.10"
          />
          <Field
            label="Expected value (optional)"
            mono
            value={str('expected')}
            onChange={set('expected')}
            errors={err('expected')}
            hint="Leave blank to accept any answer"
          />
        </>
      );
    case 'LDAP':
      return (
        <>
          <Field
            label="Server URL"
            mono
            value={str('url')}
            onChange={set('url')}
            errors={err('url')}
            hint="Use ldaps:// and port 636 for TLS."
            placeholder="ldaps://dc01.bayview.internal:636"
          />
          <Field
            label="Bind DN"
            mono
            value={str('bindDn')}
            onChange={set('bindDn')}
            errors={err('bindDn')}
            placeholder="CN=svc-status,OU=Service Accounts,DC=bayview,DC=internal"
          />
          <Field
            label="Bind password"
            type="password"
            autoComplete="new-password"
            value={bindPassword}
            onChange={(e) => onBindPasswordChange(e.target.value)}
            errors={errors.bindPassword}
            placeholder={hasSecret ? '•••• saved; leave blank to keep' : ''}
            hint="Encrypted at rest. It is never sent back to the browser."
          />
          <Field
            label="Search base (optional)"
            mono
            value={str('searchBase')}
            onChange={set('searchBase')}
            errors={err('searchBase')}
          />
          <Field
            label="Search filter (optional)"
            mono
            value={str('searchFilter')}
            onChange={set('searchFilter')}
            errors={err('searchFilter')}
            placeholder="(sAMAccountName=svc-status)"
          />
          <Field
            label="TLS servername override (optional)"
            mono
            value={str('tlsServername')}
            onChange={set('tlsServername')}
            errors={err('tlsServername')}
            hint="Must match the certificate name when you connect by IP."
          />
          <CaCertField
            value={str('caCert')}
            onChange={(caCert) => onChange({ ...draft, caCert })}
            errors={err('caCert')}
          />
        </>
      );
    case 'PING':
      return (
        <Field
          label="Host"
          mono
          value={str('host')}
          onChange={set('host')}
          errors={err('host')}
          placeholder="192.0.2.10"
          hint="TCP is more reliable where ICMP is blocked."
        />
      );
    case 'SIMULATED':
      return (
        <>
          <Field
            label="Failure probability"
            mono
            inputMode="decimal"
            value={str('failureProbability')}
            onChange={set('failureProbability')}
            errors={err('failureProbability')}
            hint="0–1 · chance any single check fails"
          />
          <Switch
            checked={bool('forcedOutage')}
            onChange={(forcedOutage) => onChange({ ...draft, forcedOutage })}
            label="Forced outage"
          />
        </>
      );
  }
}

/** PEM text, pasted or loaded from a .pem/.cer/.crt file (public data, not a secret). */
function CaCertField({
  value,
  onChange,
  errors,
}: {
  value: string;
  onChange: (value: string) => void;
  errors: readonly string[] | undefined;
}) {
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-2">
      <TextAreaField
        label="CA certificate (optional)"
        mono
        rows={value ? 6 : 3}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        errors={errors}
        placeholder="-----BEGIN CERTIFICATE-----"
        hint="Needed when the server's certificate comes from the lab AD CS root CA. Paste PEM text or choose a file."
      />
      <span className="flex gap-2">
        <button className="btn btn-sm" type="button" onClick={() => file.current?.click()}>
          Choose file
        </button>
        {value && (
          <button className="btn btn-sm btn-g" type="button" onClick={() => onChange('')}>
            Remove
          </button>
        )}
      </span>
      <input
        ref={file}
        type="file"
        accept=".pem,.cer,.crt,application/x-pem-file"
        className="sr"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          if (chosen) void chosen.text().then((text) => onChange(text.trim()));
          e.target.value = '';
        }}
      />
    </div>
  );
}
