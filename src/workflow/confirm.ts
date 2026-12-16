import { select } from '@inquirer/prompts';

// Only an explicit yes lets a change through: a cancelled or broken prompt throws, and that
// has to read as a refusal rather than as a fault or, worse, as consent.
export const confirmYes = async (message: string): Promise<boolean> => {
  try {
    const answer = await select({
      message,
      choices: [
        { name: 'Yes', value: true },
        { name: 'No', value: false },
      ],
      default: true,
    });
    return answer === true;
  } catch {
    return false;
  }
};
