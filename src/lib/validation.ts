/** Shared input patterns so every module validates the same way. */

/** E.164. Local Nigerian formats are converted client-side; the API stores one shape. */
export const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;

/** Nigerian NUBAN account number: exactly 10 digits. */
export const NUBAN_PATTERN = /^\d{10}$/;

/** Paystack bank codes are 3 to 6 digits (commercial banks and mobile-money banks). */
export const BANK_CODE_PATTERN = /^\d{3,6}$/;
