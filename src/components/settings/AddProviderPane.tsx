import { ChevronRight, Plus } from 'lucide-react';
import { VENDOR_PRESETS, type VendorGroup, type VendorPreset } from '../../constants/providerPresets';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../hooks';

export interface AddProviderPaneProps {
  onAddVendor: (vendor: VendorPreset) => void;
  onAddCustom: () => void;
}

const GROUPS: ReadonlyArray<{ key: VendorGroup; labelKey: string }> = [
  { key: 'popular', labelKey: 'set.groupPopular' },
  { key: 'gateways', labelKey: 'set.groupGateways' },
  { key: 'local', labelKey: 'set.groupLocal' },
];

const AddProviderPane = ({ onAddVendor, onAddCustom }: AddProviderPaneProps) => {
  const { classes } = useTheme();
  const { t } = useLanguage();

  return (
    <div className="space-y-4">
      {GROUPS.map(({ key, labelKey }, gIdx) => {
        const items = VENDOR_PRESETS.filter((v) => v.group === key);
        if (!items.length) return null;
        return (
          <section
            key={key}
            className={`space-y-1 ${gIdx > 0 ? `border-t pt-3.5 ${classes.hairline}` : ''}`}
          >
            <div className={`px-2 text-xs font-medium ${classes.tertiaryText}`}>{t(labelKey)}</div>
            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
              {items.map((vendor) => {
                const displayName = vendor.i18nKey ? t(vendor.i18nKey) : vendor.name;
                return (
                  <button
                    key={vendor.id}
                    type="button"
                    onClick={() => onAddVendor(vendor)}
                    className={`group flex min-h-10 items-center justify-between gap-2 rounded-[8px] px-2.5 text-left text-sm transition-colors ${classes.text} ${classes.buttonHover} ${classes.focusRing}`}
                  >
                    <span className="truncate">{displayName}</span>
                    <ChevronRight
                      aria-hidden="true"
                      size={14}
                      strokeWidth={1.6}
                      className={`shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 max-sm:opacity-60 ${classes.tertiaryText}`}
                    />
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}

      <div className={`border-t pt-3 ${classes.hairline}`}>
        <button
          type="button"
          onClick={onAddCustom}
          className={`flex min-h-10 w-full items-center justify-between rounded-[8px] px-2.5 text-sm font-medium transition-colors ${classes.mutedText} ${classes.buttonHover} ${classes.focusRing}`}
        >
          <span className="inline-flex items-center gap-2">
            <Plus size={15} strokeWidth={1.6} />
            <span>{t('set.customProviderDefaultName')}</span>
          </span>
          <ChevronRight
            aria-hidden="true"
            size={14}
            strokeWidth={1.6}
            className={classes.tertiaryText}
          />
        </button>
      </div>
    </div>
  );
};

export default AddProviderPane;
