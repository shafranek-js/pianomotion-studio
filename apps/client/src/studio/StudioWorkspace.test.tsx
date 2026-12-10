import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StudioShell } from "./StudioShell";
import { StudioWorkspace } from "./StudioWorkspace";

describe("StudioWorkspace", () => {
  it("uses one persistent scene surface in both supported modes", () => {
    for (const viewMode of ["performance", "editor"] as const) {
      const markup = renderToStaticMarkup(
        <StudioWorkspace viewMode={viewMode} scene={<canvas aria-label="Piano scene" />} />,
      );

      expect(markup).toContain('data-testid="studio-workspace"');
      expect(markup).toContain('data-testid="studio-scene-pane"');
      expect(markup).toContain('data-view="' + viewMode + '"');
      expect(markup).toContain('aria-label="Piano scene"');
      expect(markup).not.toContain("separator");
      expect(markup).not.toContain("piano-roll-viewport");
    }
  });

  it("keeps editor state mounted headlessly while the scene occupies the workspace", () => {
    const editorState = <button type="button">Assign finger</button>;
    const performance = renderToStaticMarkup(
      <StudioWorkspace viewMode="performance" scene={<canvas />} editorState={editorState} editorViewTime={3} />,
    );
    const fingering = renderToStaticMarkup(
      <StudioWorkspace viewMode="editor" scene={<canvas />} editorState={editorState} editorViewTime={3} transportTime={5} />,
    );

    expect(performance).toContain('data-testid="studio-editor-state"');
    expect(fingering).toContain('data-testid="studio-editor-state"');
    expect(performance).toContain("Assign finger");
    expect(fingering).toContain("Assign finger");
    expect(performance).toContain('aria-hidden="true" hidden=""');
    expect(fingering).toContain('aria-hidden="true" hidden=""');
    expect(performance).not.toContain("studio-editor-toolbar");
    expect(fingering).not.toContain("studio-editor-toolbar");
    expect(performance).not.toContain("studio-time-anchor");
    expect(fingering).toContain("View 0:03.0");
    expect(fingering).toContain("Playhead 0:05.0");
    expect(fingering).toContain('aria-label="Return to playhead"');
    expect(fingering).not.toContain("aria-live");
  });

  it("renders 2D/3D toggle and 3D camera presets in performance and play_along modes", () => {
    const noop = () => {};
    const hud3d = renderToStaticMarkup(
      <StudioWorkspace
        viewMode="performance"
        scene={<canvas />}
        is3DView
        onToggle3DView={noop}
        camera3DPreset="concert"
        onCamera3DPresetChange={noop}
      />,
    );

    expect(hud3d).toContain('data-testid="studio-camera-hud"');
    expect(hud3d).toContain("Concert");
    expect(hud3d).toContain("Overhead");
    expect(hud3d).toContain("Pianist POV");
    expect(hud3d).toContain("Side Arch");
    expect(hud3d).toContain('aria-label="3D camera preset"');
    expect(hud3d).toContain('<option value="concert" selected="">Concert</option>');

    const editorHud = renderToStaticMarkup(
      <StudioWorkspace
        viewMode="editor"
        scene={<canvas />}
        is3DView
        onToggle3DView={noop}
        camera3DPreset="concert"
        onCamera3DPresetChange={noop}
      />,
    );
    expect(editorHud).not.toContain('data-testid="studio-camera-hud"');

    // When showCameraHud is false, the floating canvas overlay is omitted
    const hiddenHud = renderToStaticMarkup(
      <StudioWorkspace
        viewMode="performance"
        scene={<canvas />}
        is3DView
        onToggle3DView={noop}
        camera3DPreset="concert"
        onCamera3DPresetChange={noop}
        showCameraHud={false}
      />,
    );
    expect(hiddenHud).not.toContain('data-testid="studio-camera-hud"');
  });

  it("renders 2D/3D toggle and 3D camera presets on StudioShell top header bar", () => {
    const noop = () => {};
    const shellMarkup = renderToStaticMarkup(
      <StudioShell
        projectName="Test Song"
        hasProject
        viewMode="performance"
        onViewModeChange={noop}
        is3DView
        onToggle3DView={noop}
        camera3DPreset="side_arch"
        onCamera3DPresetChange={noop}
        status={{ kind: "saved", message: "Saved" }}
        onOpenMidi={noop}
        onOpenPackage={noop}
        projectsPanel={<div />}
        inspector={<div />}
        workspace={<div />}
      />,
    );

    expect(shellMarkup).toContain('data-testid="studio-header-camera-hud"');
    expect(shellMarkup).toContain("Concert");
    expect(shellMarkup).toContain("Overhead");
    expect(shellMarkup).toContain("Pianist POV");
    expect(shellMarkup).toContain("Side Arch");
    expect(shellMarkup).toContain("2D");
    expect(shellMarkup).toContain("3D");
    expect(shellMarkup).toContain('aria-label="3D camera preset"');
    expect(shellMarkup).toContain('<option value="side_arch" selected="">Side Arch</option>');
  });

  it("renders stacked sheet pane and accessible horizontal splitter in split layout", () => {
    const markup = renderToStaticMarkup(
      <StudioWorkspace
        viewMode="performance"
        scene={<canvas aria-label="Piano scene" />}
        chordRibbon={<div data-testid="chord-ribbon">C maj</div>}
        staffRibbon={<div data-testid="mock-staff">Score</div>}
        staffLayout="split"
        staffSplitRatio={0.62}
        waveform={<div data-testid="mock-waveform">Wave</div>}
      />,
    );

    expect(markup).toContain("is-staff-split");
    expect(markup).toContain('data-testid="studio-staff-pane"');
    expect(markup).toContain('data-testid="studio-staff-splitter"');
    expect(markup).toContain('role="separator"');
    expect(markup).toContain('aria-orientation="horizontal"');
    expect(markup).toContain('aria-valuemin="35"');
    expect(markup).toContain('aria-valuemax="80"');
    expect(markup).toContain('aria-valuenow="62"');
    expect(markup).toContain('data-testid="mock-staff"');
    expect(markup).toContain('data-testid="chord-ribbon"');
    expect(markup).toContain('aria-label="Piano scene"');
    expect(markup).toContain('data-testid="mock-waveform"');
    expect(markup).not.toContain('data-testid="studio-top-ribbons"');
    expect(markup).not.toContain("is-sheet-hidden");
  });

  it("keeps the persistent scene mounted in DOM with is-sheet-hidden during Pure Sheet layout", () => {
    const markup = renderToStaticMarkup(
      <StudioWorkspace
        viewMode="play_along"
        scene={<canvas aria-label="Persistent WebGL canvas" />}
        staffRibbon={<div data-testid="mock-staff">Full Score</div>}
        staffLayout="sheet"
      />,
    );

    expect(markup).toContain("is-staff-sheet");
    expect(markup).toContain('data-testid="studio-staff-pane"');
    expect(markup).toContain('data-testid="mock-staff"');
    expect(markup).toContain('class="studio-workspace-layout__scene-host is-sheet-hidden"');
    expect(markup).toContain('aria-label="Persistent WebGL canvas"');
    expect(markup).not.toContain('data-testid="studio-staff-splitter"');
    expect(markup).not.toContain('data-testid="studio-top-ribbons"');
  });

  it("preserves legacy top-ribbons overlay in ribbon layout and hides staff panes in editor mode", () => {
    const ribbonMarkup = renderToStaticMarkup(
      <StudioWorkspace
        viewMode="performance"
        scene={<canvas aria-label="Piano scene" />}
        staffRibbon={<div data-testid="mock-staff">Ribbon Score</div>}
        staffLayout="ribbon"
      />,
    );
    expect(ribbonMarkup).toContain('data-testid="studio-top-ribbons"');
    expect(ribbonMarkup).toContain('data-testid="mock-staff"');
    expect(ribbonMarkup).not.toContain('data-testid="studio-staff-pane"');
    expect(ribbonMarkup).not.toContain('data-testid="studio-staff-splitter"');

    const editorMarkup = renderToStaticMarkup(
      <StudioWorkspace
        viewMode="editor"
        scene={<canvas aria-label="Piano scene" />}
        staffRibbon={<div data-testid="mock-staff">Score</div>}
        staffLayout="split"
      />,
    );
    expect(editorMarkup).not.toContain('data-testid="studio-staff-pane"');
    expect(editorMarkup).not.toContain('data-testid="studio-staff-splitter"');
    expect(editorMarkup).not.toContain("is-sheet-hidden");
    expect(editorMarkup).toContain('aria-label="Piano scene"');
  });

  it("mounts scoreEditor persistently, shows it in score mode, and hides WebGL scene without unmounting", () => {
    const scoreMarkup = renderToStaticMarkup(
      <StudioWorkspace
        viewMode="score"
        scene={<canvas aria-label="Persistent WebGL canvas" />}
        scoreEditor={<div data-testid="mock-score-editor">Score Editor</div>}
      />,
    );
    expect(scoreMarkup).toContain('data-testid="studio-score-editor-pane"');
    expect(scoreMarkup).toContain('data-testid="mock-score-editor"');
    expect(scoreMarkup).toContain('class="studio-workspace-layout__scene-host is-sheet-hidden"');
    expect(scoreMarkup).toContain('aria-label="Persistent WebGL canvas"');
    expect(scoreMarkup).not.toContain("is-score-hidden");

    const perfMarkup = renderToStaticMarkup(
      <StudioWorkspace
        viewMode="performance"
        scene={<canvas aria-label="Persistent WebGL canvas" />}
        scoreEditor={<div data-testid="mock-score-editor">Score Editor</div>}
      />,
    );
    expect(perfMarkup).toContain('data-testid="studio-score-editor-pane"');
    expect(perfMarkup).toContain("is-score-hidden");
    expect(perfMarkup).toContain('data-testid="mock-score-editor"');
    expect(perfMarkup).not.toContain("is-sheet-hidden");
  });
});

