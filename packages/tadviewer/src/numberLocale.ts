/*
 * The locale numbers are shown in (#175): the system's region (the desktop
 * app sets it from Electron's app.getSystemLocale(), which follows the
 * region's formats, not the UI language), or the runtime's default.
 */
let numberLocale: string | undefined = undefined;

/** Use `locale` (a BCP 47 tag, such as "pt-BR") for numbers; undefined or invalid: the default. */
export const setNumberLocale = (locale: string | undefined | null): void => {
  try {
    numberLocale = locale ? Intl.NumberFormat.supportedLocalesOf([locale])[0] : undefined;
  } catch (err) {
    numberLocale = undefined;
  }
};

export const getNumberLocale = (): string | undefined => numberLocale;
