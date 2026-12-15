import {
  serviceGroupRequestSchema,
  serviceGroupResponseSchema,
  serviceListResponseSchema,
  serviceRequestSchema,
  serviceResponseSchema,
  type ServiceDto,
  type ServiceGroupDto,
} from '@bayview/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, CircleAlert, FolderPlus, Pencil, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Drawer } from '../components/Drawer.js';
import { Field, SelectField, Switch, TextAreaField } from '../components/Field.js';
import { MonitorStatusBadge, TypeChip } from '../components/StatusBadge.js';
import { api } from '../lib/api.js';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../lib/form.js';
import { queryKeys } from '../lib/queryKeys.js';
import { PageHeader } from './AdminLayout.js';
import { useDashboard } from './Dashboard.js';

type DrawerState =
  | { kind: 'group'; group: ServiceGroupDto | null }
  | { kind: 'service'; service: ServiceDto | null; groupId: string | null };

export function useServices() {
  return useQuery({
    queryKey: queryKeys.services,
    queryFn: () => api.get('/api/services', serviceListResponseSchema).then((r) => r.groups),
  });
}

/** Moves the item at `index` one place up or down; returns the new id order. */
function moved<T extends { id: string }>(items: T[], index: number, by: -1 | 1): string[] {
  const ids = items.map((i) => i.id);
  const target = index + by;
  if (target < 0 || target >= ids.length) return ids;
  [ids[index], ids[target]] = [ids[target] as string, ids[index] as string];
  return ids;
}

/** US-18: groups and services (design: Admin-Services). Admin only. */
export function Services() {
  const queryClient = useQueryClient();
  const groups = useServices();
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.services });
    void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  };
  const failed = (err: unknown) => setNotice({ ok: false, text: errorMessage(err) });

  const reorder = useMutation({
    mutationFn: ({ url, ids }: { url: string; ids: string[] }) => api.postNoContent(url, { ids }),
    onSuccess: refresh,
    onError: (err) => {
      failed(err);
      refresh();
    },
  });

  const togglePublic = useMutation({
    mutationFn: (s: ServiceDto) =>
      api.put(
        `/api/services/${s.id}`,
        { groupId: s.groupId, name: s.name, description: s.description, isPublic: !s.isPublic },
        serviceResponseSchema,
      ),
    onSuccess: ({ service }) => {
      setNotice({
        ok: true,
        text: `${service.name} is ${service.isPublic ? 'shown on' : 'hidden from'} the status page.`,
      });
      refresh();
    },
    onError: failed,
  });

  const list = groups.data ?? [];

  return (
    <>
      <PageHeader
        title="Services & groups"
        actions={
          <>
            <button
              className="btn"
              type="button"
              onClick={() => setDrawer({ kind: 'group', group: null })}
            >
              <FolderPlus className="ic" aria-hidden="true" />
              Add group
            </button>
            <button
              className="btn btn-p"
              type="button"
              disabled={list.length === 0}
              title={list.length === 0 ? 'Add a group first' : undefined}
              onClick={() =>
                setDrawer({ kind: 'service', service: null, groupId: list[0]?.id ?? null })
              }
            >
              <Plus className="ic" aria-hidden="true" />
              Add service
            </button>
          </>
        }
      />
      <div className="content">
        <p className="tx2">
          Groups are headings on the status page. Staff see services, never monitors. Use the arrows
          to change the order.
        </p>
        <div aria-live="polite">
          {notice && (
            <div className={`callout ${notice.ok ? 'k-g' : 'k-r'}`} role="status">
              {notice.text}
            </div>
          )}
        </div>

        {groups.isPending && <p className="muted">Loading services…</p>}
        {groups.isError && (
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            {errorMessage(groups.error)}
          </div>
        )}
        {groups.data && list.length === 0 && (
          <div className="card empty">
            <h2 className="h2">No groups yet</h2>
            <p className="tx2 max-w-md">
              Add a group (a heading such as &ldquo;Office Systems&rdquo;), then add the services
              staff will recognise under it.
            </p>
          </div>
        )}

        {list.map((group, gi) => (
          <section
            key={group.id}
            className="card overflow-hidden"
            aria-labelledby={`grp-${group.id}`}
          >
            <div className="flex flex-wrap items-center gap-2 border-b border-bd px-3.5 py-2.5">
              <MoveButtons
                name={`group ${group.name}`}
                index={gi}
                count={list.length}
                disabled={reorder.isPending}
                onMove={(by) =>
                  reorder.mutate({ url: '/api/service-groups/reorder', ids: moved(list, gi, by) })
                }
              />
              <h2 className="h2" id={`grp-${group.id}`}>
                {group.name}
              </h2>
              <span className="muted text-xs">
                Group · {group.services.length} service{group.services.length === 1 ? '' : 's'}
              </span>
              <span className="ml-auto flex gap-1.5">
                <button
                  className="btn btn-sm btn-g"
                  type="button"
                  aria-label={`Rename group ${group.name}`}
                  onClick={() => setDrawer({ kind: 'group', group })}
                >
                  Rename
                </button>
                <button
                  className="btn btn-sm"
                  type="button"
                  aria-label={`Add service to ${group.name}`}
                  onClick={() => setDrawer({ kind: 'service', service: null, groupId: group.id })}
                >
                  Add service
                </button>
              </span>
            </div>
            {group.services.length === 0 ? (
              <p className="muted px-3.5 py-3 text-[13px]">No services in this group yet.</p>
            ) : (
              <ul className="m-0 list-none p-0">
                {group.services.map((service, si) => (
                  <li
                    key={service.id}
                    className="flex flex-wrap items-center gap-3 border-b border-bd px-3.5 py-2.5 last:border-b-0"
                  >
                    <MoveButtons
                      name={service.name}
                      index={si}
                      count={group.services.length}
                      disabled={reorder.isPending}
                      onMove={(by) =>
                        reorder.mutate({
                          url: `/api/service-groups/${group.id}/services/reorder`,
                          ids: moved(group.services, si, by),
                        })
                      }
                    />
                    <span className="flex min-w-0 flex-[1_1_260px] flex-col">
                      <strong className="text-[13px]">{service.name}</strong>
                      <span className="muted text-xs">
                        {service.description || 'No description'}
                      </span>
                    </span>
                    <span className="muted text-xs">
                      {service.monitorCount} monitor{service.monitorCount === 1 ? '' : 's'}
                    </span>
                    <Switch
                      checked={service.isPublic}
                      label="Public"
                      ariaLabel={`Show ${service.name} on the public status page`}
                      disabled={togglePublic.isPending}
                      onChange={() => togglePublic.mutate(service)}
                    />
                    <button
                      className="ibtn"
                      type="button"
                      aria-label={`Edit ${service.name}`}
                      onClick={() =>
                        setDrawer({ kind: 'service', service, groupId: service.groupId })
                      }
                    >
                      <Pencil className="ic" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>

      {drawer?.kind === 'group' && (
        <GroupDrawer
          group={drawer.group}
          onClose={() => setDrawer(null)}
          onDone={(text) => {
            setDrawer(null);
            setNotice({ ok: true, text });
            refresh();
          }}
        />
      )}
      {drawer?.kind === 'service' && (
        <ServiceDrawer
          service={drawer.service}
          groupId={drawer.groupId}
          groups={list}
          onClose={() => setDrawer(null)}
          onDone={(text) => {
            setDrawer(null);
            setNotice({ ok: true, text });
            refresh();
          }}
        />
      )}
    </>
  );
}

function MoveButtons({
  name,
  index,
  count,
  disabled,
  onMove,
}: {
  name: string;
  index: number;
  count: number;
  disabled: boolean;
  onMove: (by: -1 | 1) => void;
}) {
  return (
    <span className="flex flex-col">
      <button
        className="handle"
        style={{ height: 16 }}
        type="button"
        aria-label={`Move ${name} up`}
        disabled={disabled || index === 0}
        onClick={() => onMove(-1)}
      >
        <ChevronUp className="ic" aria-hidden="true" />
      </button>
      <button
        className="handle"
        style={{ height: 16 }}
        type="button"
        aria-label={`Move ${name} down`}
        disabled={disabled || index === count - 1}
        onClick={() => onMove(1)}
      >
        <ChevronDown className="ic" aria-hidden="true" />
      </button>
    </span>
  );
}

function GroupDrawer({
  group,
  onClose,
  onDone,
}: {
  group: ServiceGroupDto | null;
  onClose: () => void;
  onDone: (notice: string) => void;
}) {
  const [name, setName] = useState(group?.name ?? '');
  const [errors, setErrors] = useState<FieldErrors>({});

  const save = useMutation({
    mutationFn: (body: { name: string }) =>
      group
        ? api.put(`/api/service-groups/${group.id}`, body, serviceGroupResponseSchema)
        : api.post('/api/service-groups', body, serviceGroupResponseSchema),
    onSuccess: ({ group: g }) =>
      onDone(group ? `Group renamed to ${g.name}.` : `Group ${g.name} added.`),
    onError: (err) => setErrors({ ...apiFieldErrors(err), _: [errorMessage(err)] }),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/api/service-groups/${group?.id ?? ''}`),
    onSuccess: () => onDone(`Group ${group?.name ?? ''} deleted.`),
    onError: (err) => setErrors({ _: [errorMessage(err)] }),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = serviceGroupRequestSchema.safeParse({ name });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    save.mutate(parsed.data);
  }

  const blocked = (group?.services.length ?? 0) > 0;
  return (
    <Drawer
      title={group ? 'Rename group' : 'Add group'}
      onClose={onClose}
      onSubmit={onSubmit}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-p" type="submit" disabled={save.isPending}>
            {group ? 'Save group' : 'Add group'}
          </button>
        </>
      }
    >
      {errors._ && (
        <div className="callout k-r" role="alert">
          {errors._.join(' ')}
        </div>
      )}
      <Field
        label="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        errors={errors.name}
        hint="A heading on the public status page, e.g. Office Systems."
      />
      {group && (
        <div className="flex flex-col gap-2 border-t border-bd pt-4">
          <p className="lbl">Delete group</p>
          {blocked && <p className="hint">Move or delete this group&apos;s services first.</p>}
          <button
            className="btn btn-d self-start"
            type="button"
            disabled={blocked || remove.isPending}
            onClick={() => remove.mutate()}
          >
            Delete group
          </button>
        </div>
      )}
    </Drawer>
  );
}

function ServiceDrawer({
  service,
  groupId,
  groups,
  onClose,
  onDone,
}: {
  service: ServiceDto | null;
  groupId: string | null;
  groups: ServiceGroupDto[];
  onClose: () => void;
  onDone: (notice: string) => void;
}) {
  const [form, setForm] = useState({
    name: service?.name ?? '',
    groupId: service?.groupId ?? groupId ?? groups[0]?.id ?? '',
    description: service?.description ?? '',
    isPublic: service?.isPublic ?? true,
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const dashboard = useDashboard();
  const monitors =
    dashboard.data?.groups.flatMap((g) => g.services).find((s) => s.id === service?.id)?.monitors ??
    [];

  const save = useMutation({
    mutationFn: (body: typeof form) =>
      service
        ? api.put(`/api/services/${service.id}`, body, serviceResponseSchema)
        : api.post('/api/services', body, serviceResponseSchema),
    onSuccess: ({ service: s }) => onDone(service ? `${s.name} saved.` : `${s.name} added.`),
    onError: (err) => setErrors({ ...apiFieldErrors(err), _: [errorMessage(err)] }),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/api/services/${service?.id ?? ''}`),
    onSuccess: () => onDone(`${service?.name ?? 'Service'} deleted.`),
    onError: (err) => setErrors({ _: [errorMessage(err)] }),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = serviceRequestSchema.safeParse(form);
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    save.mutate(form);
  }

  const monitorCount = service?.monitorCount ?? 0;
  return (
    <Drawer
      title={service ? 'Edit service' : 'Add service'}
      onClose={onClose}
      onSubmit={onSubmit}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-p" type="submit" disabled={save.isPending}>
            {service ? 'Save service' : 'Add service'}
          </button>
        </>
      }
    >
      {errors._ && (
        <div className="callout k-r" role="alert">
          {errors._.join(' ')}
        </div>
      )}
      <Field
        label="Name"
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
        errors={errors.name}
        hint="Shown on the public status page."
      />
      <SelectField
        label="Group"
        value={form.groupId}
        onChange={(e) => setForm({ ...form, groupId: e.target.value })}
        errors={errors.groupId}
      >
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        label="Description"
        rows={2}
        value={form.description}
        onChange={(e) => setForm({ ...form, description: e.target.value })}
        errors={errors.description}
        hint="One plain line for non-technical staff."
      />
      <Switch
        checked={form.isPublic}
        onChange={(isPublic) => setForm({ ...form, isPublic })}
        label="Show on public status page"
      />

      {service && (
        <>
          <div className="flex flex-col gap-2 border-t border-bd pt-4">
            <p className="lbl">Monitors in this service</p>
            {monitors.length === 0 ? (
              <p className="hint">None yet.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {monitors.map((m) => (
                  <li key={m.id} className="flex items-center gap-2">
                    <MonitorStatusBadge status={m.status} />
                    <Link to={`/admin/monitors/${m.id}`}>{m.name}</Link>
                    <TypeChip type={m.type} />
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-col gap-2 border-t border-bd pt-4">
            <p className="lbl">Delete service</p>
            {monitorCount > 0 && (
              <p className="hint">
                Move or delete this service&apos;s {monitorCount} monitor
                {monitorCount === 1 ? '' : 's'} first.
              </p>
            )}
            <button
              className="btn btn-d self-start"
              type="button"
              disabled={monitorCount > 0 || remove.isPending}
              onClick={() => remove.mutate()}
            >
              Delete service
            </button>
          </div>
        </>
      )}
    </Drawer>
  );
}
