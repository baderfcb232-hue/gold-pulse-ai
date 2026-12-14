// Offline V17 lot exception, in dollars. Never resize an already affordable order.
import {positionRisk,standard} from './gold-open-policy.mjs';

export const dailyLossFraction=.05;
export const maxMinimumUSD=10;
export const maxMinimumFraction=maxMinimumUSD/2000;
export function minimumOnly(balance,d,spread,m,lot,remaining){
 const base=positionRisk(balance,d,spread,m,lot);
 if(base||!lot)return base;
 if(lot.min!==standard.min||lot.contract!==standard.contract||lot.step!==standard.step)
  throw Error('UNSUPPORTED_LOT_EXCEPTION');
 if(!Number.isFinite(remaining)||remaining<0)throw Error('INVALID_REMAINING_RISK');
 const budget=Math.min(maxMinimumUSD,balance*maxMinimumFraction,remaining);
 const required=lot.min*lot.contract*(d*(1+.05*m)+.2*m*spread);
 // Absorb only binary rounding at the exact boundary (e.g. 10.000000000000002).
 return required<=budget+2*Number.EPSILON*budget?lot.min*lot.contract*d:0;
}
