import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DesktopDownloadButton } from "../DesktopDownloadButton";
import * as pwaUtils from "@/lib/pwa/pwa-utils";

describe("DesktopDownloadButton minimal login variant", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders minimalist 'Install Now' button on desktop browser outside Electron", () => {
    vi.spyOn(pwaUtils, "isMobileOrIos").mockReturnValue({
      isMobile: false,
      isIos: false,
    });
    vi.spyOn(pwaUtils, "isElectron").mockReturnValue(false);

    render(<DesktopDownloadButton variant="minimal" />);
    const btn = screen.getByRole("button", { name: /install now/i });
    expect(btn).toBeInTheDocument();
    expect(btn.className).toContain("lg:inline-flex");

    fireEvent.click(btn);
    expect(screen.getByText("Plexi ERP for Windows")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /download installer/i })
    ).toBeInTheDocument();
  });

  it("stays hidden on mobile devices", () => {
    vi.spyOn(pwaUtils, "isMobileOrIos").mockReturnValue({
      isMobile: true,
      isIos: false,
    });
    vi.spyOn(pwaUtils, "isElectron").mockReturnValue(false);

    const { container } = render(<DesktopDownloadButton variant="minimal" />);
    expect(container.firstChild).toBeNull();
  });

  it("stays hidden when running inside Electron desktop shell", () => {
    vi.spyOn(pwaUtils, "isMobileOrIos").mockReturnValue({
      isMobile: false,
      isIos: false,
    });
    vi.spyOn(pwaUtils, "isElectron").mockReturnValue(true);

    const { container } = render(<DesktopDownloadButton variant="minimal" />);
    expect(container.firstChild).toBeNull();
  });
});
