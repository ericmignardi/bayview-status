import {
  createUserRequestSchema,
  resetPasswordRequestSchema,
  userListResponseSchema,
  userResponseSchema,
  type Role,
  type UserDto,
} from '@bayview/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, KeyRound, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { AccountBadge, ROLE_LABEL, RoleBadge } from '../components/Badges.js';
import { Drawer } from '../components/Drawer.js';
import { Field } from '../components/Field.js';
import { api } from '../lib/api.js';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../lib/form.js';
import { formatDateTime, formatFull } from '../lib/format.js';
import { PageHeader, useCurrentUser } from './AdminLayout.js';

const USERS_KEY = ['users'] as const;

/** US-02 (design: Admin-Users). */
export function Users() {
  const me = useCurrentUser();
  const queryClient = useQueryClient();
  const [drawer, setDrawer] = useState<{ kind: 'add' } | { kind: 'reset'; user: UserDto } | null>(
    null,
  );
  // Announced politely to screen readers, and shown above the table.
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const users = useQuery({
    queryKey: USERS_KEY,
    queryFn: () => api.get('/api/users', userListResponseSchema).then((r) => r.users),
  });

  const setActive = useMutation({
    mutationFn: ({ user, active }: { user: UserDto; active: boolean }) =>
      api.post(`/api/users/${user.id}/${active ? 'enable' : 'disable'}`, {}, userResponseSchema),
    onSuccess: ({ user }) => {
      setNotice({
        ok: true,
        text: `${user.name} is ${user.isActive ? 'enabled' : 'disabled and signed out'}.`,
      });
      void queryClient.invalidateQueries({ queryKey: USERS_KEY });
    },
    onError: (err) => setNotice({ ok: false, text: errorMessage(err) }),
  });

  return (
    <>
      <PageHeader
        title="Users"
        actions={
          <button className="btn btn-p" type="button" onClick={() => setDrawer({ kind: 'add' })}>
            <UserPlus className="ic" aria-hidden="true" />
            Add user
          </button>
        }
      />
      <div className="content">
        <div aria-live="polite">
          {notice && (
            <div className={`callout ${notice.ok ? 'k-g' : 'k-r'}`} role="status">
              {notice.text}
            </div>
          )}
        </div>

        {users.isPending && <p className="muted">Loading users…</p>}
        {users.isError && (
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            {errorMessage(users.error)}
          </div>
        )}
        {users.data && (
          <div className="card overflow-x-auto">
            <table className="tbl" aria-label="Staff users">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Account</th>
                  <th scope="col">Last sign-in</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.data.map((user) => {
                  const isMe = user.id === me.id;
                  return (
                    <tr key={user.id}>
                      <td>
                        <strong>{user.name}</strong>
                        {isMe && <span className="muted"> (you)</span>}
                      </td>
                      <td className="mono tx2">{user.email}</td>
                      <td>
                        <RoleBadge role={user.role} />
                      </td>
                      <td>
                        <AccountBadge isActive={user.isActive} />
                      </td>
                      <td
                        className="mono tx2"
                        title={user.lastLoginAt ? formatFull(user.lastLoginAt) : undefined}
                      >
                        {formatDateTime(user.lastLoginAt)}
                      </td>
                      <td>
                        <span className="flex gap-1.5">
                          <button
                            className="btn btn-sm"
                            type="button"
                            disabled={(isMe && user.isActive) || setActive.isPending}
                            title={isMe ? 'You can’t disable yourself' : undefined}
                            aria-label={`${user.isActive ? 'Disable' : 'Enable'} ${user.name}`}
                            onClick={() => setActive.mutate({ user, active: !user.isActive })}
                          >
                            {user.isActive ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            className="btn btn-sm btn-g"
                            type="button"
                            aria-label={`Reset password for ${user.name}`}
                            onClick={() => setDrawer({ kind: 'reset', user })}
                          >
                            <KeyRound className="ic" aria-hidden="true" />
                            Reset password
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {drawer?.kind === 'add' && (
        <AddUserDrawer
          onClose={() => setDrawer(null)}
          onDone={(user) => {
            setDrawer(null);
            setNotice({
              ok: true,
              text: `Added ${user.name}. Share the temporary password with them securely.`,
            });
            void queryClient.invalidateQueries({ queryKey: USERS_KEY });
          }}
        />
      )}
      {drawer?.kind === 'reset' && (
        <ResetPasswordDrawer
          user={drawer.user}
          onClose={() => setDrawer(null)}
          onDone={() => {
            setNotice({
              ok: true,
              text: `Password reset for ${drawer.user.name}. They've been signed out of other sessions.`,
            });
            setDrawer(null);
          }}
        />
      )}
    </>
  );
}

function AddUserDrawer({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (user: UserDto) => void;
}) {
  const [form, setForm] = useState({
    name: '',
    email: '',
    role: 'TECHNICIAN' as Role,
    password: '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const create = useMutation({
    mutationFn: (input: unknown) => api.post('/api/users', input, userResponseSchema),
    onSuccess: ({ user }) => onDone(user),
    onError: (err) => setErrors({ ...apiFieldErrors(err), _: [errorMessage(err)] }),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    // Same schema as the server, so most mistakes are caught before the request.
    const parsed = createUserRequestSchema.safeParse(form);
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    create.mutate(parsed.data);
  }

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <Drawer
      title="Add user"
      onClose={onClose}
      onSubmit={onSubmit}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-p" type="submit" disabled={create.isPending}>
            {create.isPending ? 'Adding…' : 'Add user'}
          </button>
        </>
      }
    >
      {errors._ && !Object.keys(errors).some((k) => k !== '_') && (
        <div className="callout k-r" role="alert">
          {errors._.join(' ')}
        </div>
      )}
      <Field label="Full name" value={form.name} onChange={set('name')} errors={errors.name} />
      <Field
        label="Email"
        type="email"
        autoComplete="off"
        value={form.email}
        onChange={set('email')}
        errors={errors.email}
      />
      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="lbl mb-1.5">Role</legend>
        <div className="seg-ctl" role="radiogroup" aria-label="Role">
          {(['TECHNICIAN', 'ADMIN'] as const).map((role) => (
            <button
              key={role}
              type="button"
              role="radio"
              aria-checked={form.role === role}
              aria-pressed={form.role === role}
              onClick={() => setForm((f) => ({ ...f, role }))}
            >
              {ROLE_LABEL[role]}
            </button>
          ))}
        </div>
        <p className="hint">Admins also manage monitors, services, users and notifications.</p>
      </fieldset>
      <Field
        label="Temporary password"
        type="password"
        autoComplete="new-password"
        value={form.password}
        onChange={set('password')}
        errors={errors.password}
        hint="At least 12 characters. Share it with them securely."
      />
    </Drawer>
  );
}

function ResetPasswordDrawer({
  user,
  onClose,
  onDone,
}: {
  user: UserDto;
  onClose: () => void;
  onDone: () => void;
}) {
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const reset = useMutation({
    mutationFn: (input: unknown) =>
      api.post(`/api/users/${user.id}/reset-password`, input, userResponseSchema),
    onSuccess: onDone,
    onError: (err) => setErrors({ password: [errorMessage(err)], ...apiFieldErrors(err) }),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = resetPasswordRequestSchema.safeParse({ password });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    reset.mutate(parsed.data);
  }

  return (
    <Drawer
      title={`Reset password for ${user.name}`}
      onClose={onClose}
      onSubmit={onSubmit}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-p" type="submit" disabled={reset.isPending}>
            {reset.isPending ? 'Saving…' : 'Reset password'}
          </button>
        </>
      }
    >
      <p className="tx2">
        Set a new temporary password for <span className="mono">{user.email}</span>. Their other
        sessions end straight away.
      </p>
      <Field
        label="New temporary password"
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        errors={errors.password}
        hint="At least 12 characters."
      />
    </Drawer>
  );
}
