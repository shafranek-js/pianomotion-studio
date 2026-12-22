import { useState } from "react";
import { useI18n } from "../i18n";
import { StudioDialog } from "./StudioDialog";

export function ProjectPackageExportDialog({ disabled, onClose, onExport }: {
  disabled: boolean;
  onClose(): void;
  onExport(includeSourceMusicXml: boolean): void;
}) {
  const { dict } = useI18n();
  const [includeSourceMusicXml, setIncludeSourceMusicXml] = useState(false);

  return (
    <StudioDialog title={dict.header.exportPackage} description={dict.notation.packageOptions} onClose={onClose}>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) onExport(includeSourceMusicXml);
      }}>
        <label>
          <input name="export-include-musicxml" type="checkbox" checked={includeSourceMusicXml}
            onChange={(event) => setIncludeSourceMusicXml(event.currentTarget.checked)} />
          {dict.notation.includeSourceMusicXml}
        </label>
        <div className="studio-confirm-actions">
          <button type="submit" disabled={disabled}>{dict.notation.downloadPackage}</button>
          <button type="button" onClick={onClose}>{dict.common.cancel}</button>
        </div>
      </form>
    </StudioDialog>
  );
}
