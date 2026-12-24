/** Safe domain messages are generated locally; never copy provider exceptions or bodies. */
export const domainErrors = {
  INVALID_MEDIA_REFERENCE: 'Invalid media reference',
  INVALID_DESTINATIONS: 'Select between one and three destinations',
  INVALID_DESTINATION: 'Invalid destination',
  INVALID_CAPTION: 'Invalid or oversized caption',
  INVALID_CONSENT: 'Invalid UTC consent instant',
  DUPLICATE_PLATFORM: 'Duplicate platform',
  UNSUPPORTED_MODE: 'Draft mode is only supported for TikTok',
  PRIVACY_REQUIRED: 'TikTok requires explicit privacy choice',
  INVALID_PRIVACY: 'Invalid privacy choice',
  INVALID_IDEMPOTENCY_KEY: 'Invalid idempotency key',
  IDEMPOTENCY_CONFLICT: 'Idempotency conflict',
  INVALID_CLOCK: 'Invalid execution clock',
  INVALID_EXECUTION_OPTIONS: 'Invalid timeout configuration',
  DESTINATION_NOT_FOUND: 'Destination not in batch',
  INVALID_TRANSITION: 'Invalid delivery state transition',
  INVALID_REMOTE_RESULT: 'Invalid provider completion result',
  REMOTE_RECEIPT_MISMATCH: 'Receipt does not match active remote submission',
  REMOTE_MODE_MISMATCH: 'Completion does not match approved mode',
} as const;
export type DomainErrorCode = keyof typeof domainErrors;
export class DomainError extends Error {
  readonly code: DomainErrorCode;
  constructor(code: DomainErrorCode) {
    super(domainErrors[code]); this.name = 'DomainError'; this.code = code;
  }
}

export const deliveryErrors = {
  PROVIDER_OUTCOME_UNKNOWN: 'Provider outcome unknown; reconcile before retry',
  PROVIDER_INVALID_RECEIPT: 'Provider returned an invalid receipt; reconcile before retry',
  PROVIDER_TIMEOUT: 'Provider did not respond before the timeout; reconcile before retry',
  PROVIDER_MODE_MISMATCH: 'Provider result does not match the approved mode; reconcile before retry',
  PROVIDER_REJECTED: 'Provider rejected the submission',
  PROVIDER_RETRYABLE: 'Provider definitively rejected the attempt; retry scheduled',
  AUTH_REQUIRED: 'Account authorization requires attention',
  PERMISSION_REQUIRED: 'Account permissions require attention',
  ACCOUNT_REVIEW_REQUIRED: 'Account or application review is required',
  MEDIA_REJECTED: 'Provider rejected the media',
  CAPTION_REJECTED: 'Provider rejected the caption',
  RATE_LIMIT: 'Provider quota requires a delay',
  TEMPORARY_UNAVAILABLE: 'Provider temporarily unavailable; attempt definitively rejected',
  ACTION_REQUIRED: 'Submission requires an explicit action',
  INVALID_RETRY_DELAY: 'Retry delay invalid or beyond the supported automatic window; review required',
  RETRY_BUDGET_EXHAUSTED: 'Automatic retry budget exhausted',
  ADAPTER_UNAVAILABLE: 'No usable publisher is configured for this destination',
  REMOTE_FAILED: 'Provider confirmed a failed submission',
} as const;
export type DeliveryErrorCode = keyof typeof deliveryErrors;
