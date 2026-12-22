import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n";
import type { CustomCameraView } from "../settings";
import { CustomCameraMenu } from "./CustomCameraMenu.tsx";
import { StudioShell } from "./StudioShell.tsx";

const SAMPLE_VIEWS: CustomCameraView[] = [
  {
    id: "cam-1",
    name: "Close-up RH",
    view: {
      preset: "concert",
      position: [4, 15, 8],
      target: [4, 0, 0],
      fov: 38,
      viewportWidth: 1440,
      viewportHeight: 900,
    },
  },
];

describe("CustomCameraMenu", () => {
  it("renders Custom trigger by default and highlights the active custom view name", () => {
    const idleMarkup = renderToStaticMarkup(
      <I18nProvider>
        <CustomCameraMenu
          views={[]}
          activeViewId={null}
          onSelect={() => {}}
          onSaveNew={() => {}}
        />
      </I18nProvider>,
    );
    expect(idleMarkup).toContain('data-testid="studio-custom-camera-trigger"');
    expect(idleMarkup).toContain(">Custom<");
    expect(idleMarkup).not.toContain("is-active");

    const activeMarkup = renderToStaticMarkup(
      <I18nProvider>
        <CustomCameraMenu
          views={SAMPLE_VIEWS}
          activeViewId="cam-1"
          onSelect={() => {}}
          onSaveNew={() => {}}
        />
      </I18nProvider>,
    );
    expect(activeMarkup).toContain("is-active");
    expect(activeMarkup).toContain(">Close-up RH<");
  });

  it("keeps built-in presets in preset-group and clears their active state when a custom view is selected", () => {
    const markup = renderToStaticMarkup(
      <I18nProvider>
        <StudioShell
          projectName="Test Song"
          hasProject
          viewMode="performance"
          onViewModeChange={() => {}}
          is3DView
          onToggle3DView={() => {}}
          camera3DPreset="concert"
          onCamera3DPresetChange={() => {}}
          customCameraViews={SAMPLE_VIEWS}
          activeCustomCameraId="cam-1"
          onSelectCustomCameraView={() => {}}
          onSaveCustomCameraView={() => {}}
          autoFitActiveKeys
          onToggleAutoFitActiveKeys={() => {}}
          status={{ kind: "saved", message: "Saved" }}
          onOpenMidi={() => {}}
          onOpenPackage={() => {}}
          projectsPanel={<div />}
          inspector={<div />}
          workspace={<div />}
        />
      </I18nProvider>,
    );

    const presetGroupMatch = markup.match(/<div class="studio-camera-hud__preset-group"[^>]*>([\s\S]*?)<\/div>/);
    expect(presetGroupMatch).toBeTruthy();
    const presetGroupHtml = presetGroupMatch![1]!;
    // Strictly the 5 built-in preset buttons remain inside preset-group.
    expect((presetGroupHtml.match(/<button\b/g) ?? []).length).toBe(5);
    // None of the built-in presets should be marked active while a custom view is active.
    expect(presetGroupHtml).not.toContain('aria-pressed="true"');
    // Custom view trigger is rendered adjacent to preset-group and marked active.
    expect(markup).toContain('data-testid="studio-custom-camera-trigger"');
    expect(markup).toContain("Close-up RH");
    // Mobile select exposes custom views under an optgroup.
    expect(markup).toContain('<optgroup label="Custom views">');
    expect(markup).toContain('value="custom:cam-1"');
  });
});
