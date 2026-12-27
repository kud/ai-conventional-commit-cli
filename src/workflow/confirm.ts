import { select } from '@inquirer/prompts';
import { railConfirm } from './rail.js';
import { discardTypeAhead } from './type-ahead.js';

// Enter means yes. Throws when nobody can answer, or on Ctrl-C.
export const askYesNo = async (message: string): Promise<boolean> => {
  const answer = await railConfirm(message);
  if (answer !== undefined) return answer;
  await discardTypeAhead();
  return select({
    message,
    choices: [
      { name: 'Yes', value: true },
      { name: 'No', value: false },
    ],
    default: true,
  });
};

// Only an explicit yes lets a change through: a cancelled or broken prompt throws, and that
// has to read as a refusal rather than as a fault or, worse, as consent.
export const confirmYes = async (message: string): Promise<boolean> => {
  try {
    return (await askYesNo(message)) === true;
  } catch {
    return false;
  }
};
