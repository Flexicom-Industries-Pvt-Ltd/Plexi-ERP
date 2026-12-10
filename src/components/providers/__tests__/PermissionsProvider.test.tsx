import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  PermissionsProvider,
  useModulePermissions,
} from "../PermissionsProvider";

function Probe({ modules }: { modules: string | string[] }) {
  const perms = useModulePermissions(modules);
  return <pre data-testid="perms">{JSON.stringify(perms)}</pre>;
}

describe("<PermissionsProvider /> & useModulePermissions", () => {
  it("fails closed when rendered outside PermissionsProvider", () => {
    render(<Probe modules="PRINTING" />);
    const parsed = JSON.parse(screen.getByTestId("perms").textContent || "{}");
    expect(parsed).toEqual({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      canWrite: false,
      isSuperAdmin: false,
    });
  });

  it("grants full CRUD + isSuperAdmin for SUPERADMIN context", () => {
    render(
      <PermissionsProvider isSuperAdmin={true} permissions={[]}>
        <Probe modules="SETTINGS" />
      </PermissionsProvider>
    );
    const parsed = JSON.parse(screen.getByTestId("perms").textContent || "{}");
    expect(parsed).toEqual({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
      canWrite: true,
      isSuperAdmin: true,
    });
  });

  it("enforces granular Read-Only vs Create/Update/Delete across multi-module probes", () => {
    const permissions = [
      {
        module: "CONVERTEX",
        canRead: true,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
      },
      {
        module: "PRINTING",
        canRead: true,
        canCreate: false,
        canUpdate: true,
        canDelete: false,
      },
    ];

    const { rerender } = render(
      <PermissionsProvider isSuperAdmin={false} permissions={permissions}>
        <Probe modules={["CONVERTEX", "PRODUCTION"]} />
      </PermissionsProvider>
    );

    expect(
      JSON.parse(screen.getByTestId("perms").textContent || "{}")
    ).toEqual({
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      canWrite: false,
      isSuperAdmin: false,
    });

    rerender(
      <PermissionsProvider isSuperAdmin={false} permissions={permissions}>
        <Probe modules={["PRINTING", "PRODUCTION"]} />
      </PermissionsProvider>
    );

    expect(
      JSON.parse(screen.getByTestId("perms").textContent || "{}")
    ).toEqual({
      canRead: true,
      canCreate: false,
      canUpdate: true,
      canDelete: false,
      canWrite: true,
      isSuperAdmin: false,
    });

    rerender(
      <PermissionsProvider isSuperAdmin={false} permissions={permissions}>
        <Probe modules="SETTINGS" />
      </PermissionsProvider>
    );

    expect(
      JSON.parse(screen.getByTestId("perms").textContent || "{}")
    ).toEqual({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      canWrite: false,
      isSuperAdmin: false,
    });
  });
});
