"use client";
import { Admin as AdminComponent, type cnst, fetch, st } from "@libs/shared/client";
import type { ClientInit, ClientView } from "akanjs/fetch";
import { Load, Model } from "akanjs/ui";

export const View = ({ view }: { view: ClientView<"admin", cnst.Admin> }) => {
  return <Load.View view={view} renderView={(admin) => <AdminComponent.View.General admin={admin} />} />;
};

interface TableProps {
  className?: string;
  init: ClientInit<"admin", cnst.LightAdmin>;
}
export const Table = ({ className, init }: TableProps) => {
  return (
    <Load.Units
      className={className}
      init={init}
      renderItem={(admin) => <AdminComponent.Unit.Row key={admin.id} admin={admin} />}
    />
  );
};

interface AccountsProps {
  viewInUrl?: boolean;
  renderViewTitle?: false;
  renderTitle?: (admin: cnst.Admin) => string;
}
export const Accounts = (props: AccountsProps) => {
  const me = st.use.me();
  return (
    <Model.AdminPanel
      {...props}
      slice={fetch.slice.admin}
      components={AdminComponent}
      actions={(admin: cnst.Admin) => [
        "edit",
        "remove",
        me.hasAccess("admin") && admin.id !== me.id ? (
          <AdminComponent.Util.ManageAdminRole key={`role-${admin.id}`} id={admin.id} roles={admin.roles} />
        ) : null,
        me.hasAccess("superAdmin") && admin.id !== me.id ? (
          <AdminComponent.Util.ManageSuperAdminRole key={`super-${admin.id}`} id={admin.id} roles={admin.roles} />
        ) : null,
        me.hasAccess("superAdmin") || admin.id === me.id ? (
          <AdminComponent.Util.SetPassword key={`password-${admin.id}`} id={admin.id} />
        ) : null,
      ]}
    />
  );
};
