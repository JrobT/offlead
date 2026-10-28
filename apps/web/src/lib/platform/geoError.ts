/**
 * Why a location request failed, the same on web and Android. `denied` is the
 * user saying no to this app; `off` is Location switched off for the whole
 * phone (Android reports that separately; browsers can't tell it from
 * `unavailable`).
 */
export type GeoErrorCode = 'denied' | 'off' | 'unavailable' | 'timeout' | 'failed';

export class GeoError extends Error {
  readonly code: GeoErrorCode;

  constructor(code: GeoErrorCode, message: string) {
    super(message);
    this.name = 'GeoError';
    this.code = code;
  }
}
