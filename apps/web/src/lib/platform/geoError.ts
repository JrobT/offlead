/** Why a location request failed, the same on web and Android. */
export type GeoErrorCode = 'denied' | 'unavailable' | 'timeout' | 'failed';

export class GeoError extends Error {
  readonly code: GeoErrorCode;

  constructor(code: GeoErrorCode, message: string) {
    super(message);
    this.name = 'GeoError';
    this.code = code;
  }
}
