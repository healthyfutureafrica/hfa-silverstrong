// Cameroon mobile numbers: 9 digits starting with 6, stored as 2376XXXXXXXX.
//
// Numbers move between operators (number portability), so the prefix is only a guess used to pre-select the operator
// in the payment form. The payer always chooses, and the operator itself refuses a number that is not one of its
// wallets. Original allocations: MTN 67x, 650-654, 680-684; Orange 69x, 655-659, 685-689.

const digitsOf = input => String(input || '').replace(/\D/g, '').replace(/^00/, '');

/** '6 77 12 34 56', '+237677123456', '00237677123456' -> '237677123456'; anything else -> null. */
function cameroonMobile(input) {
  let digits = digitsOf(input);
  if (digits.length === 12 && digits.startsWith('237')) digits = digits.slice(3);
  return /^6\d{8}$/.test(digits) ? `237${digits}` : null;
}

/** '237677123456' -> '677123456' (the 9-digit form Orange expects). */
const localNumber = msisdn => String(msisdn).replace(/^237/, '');

/** 'mtn_momo' | 'orange_money' | null, from the number's original allocation. */
function guessOperator(input) {
  const msisdn = cameroonMobile(input);
  if (!msisdn) return null;
  const local = localNumber(msisdn);
  if (/^6(7\d|5[0-4]|8[0-4])/.test(local)) return 'mtn_momo';
  if (/^6(9\d|5[5-9]|8[5-9])/.test(local)) return 'orange_money';
  return null;
}

module.exports = { cameroonMobile, localNumber, guessOperator };
