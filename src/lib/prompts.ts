import type { Template } from '../types';

export const TEMPLATES: Template[] = [
  {
    id: 'tpl-morning',
    name: 'Morning Check-In',
    description: 'Set the tone before the day gets loud.',
    title: 'Morning check-in',
    notebook: 'Daily Log',
    mood: 'Focused',
    body:
      'Sleep and energy:\n\nOne priority for today:\n\nWhat I will protect my time from:\n\nSmall win I am carrying forward:\n',
  },
  {
    id: 'tpl-evening',
    name: 'Evening Reflection',
    description: 'Close the day without carrying it to bed.',
    title: 'Evening reflection',
    notebook: 'Daily Log',
    mood: 'Calm',
    body:
      'What went well today:\n\nWhat felt difficult, and how I handled it:\n\nWhat I would do differently:\n\nOne thing I am leaving behind tonight:\n',
  },
  {
    id: 'tpl-urge',
    name: 'Urge Surfing',
    description: 'Observe the urge instead of obeying it.',
    title: 'Urge surfing',
    notebook: 'Recovery',
    mood: 'Restless',
    body:
      'What I noticed (urge, thought, sensation):\n\nIntensity right now (1–10):\n\nWhat it is asking for underneath:\n\nWhat I will do for the next ten minutes:\n\nAfter ten minutes, intensity is now:\n',
  },
  {
    id: 'tpl-gratitude',
    name: 'Gratitude',
    description: 'Three specific things, however small.',
    title: 'Three good things',
    notebook: 'Gratitude',
    mood: 'Grateful',
    body:
      'Today I am grateful for:\n1. \n2. \n3. \n\nA person who made today lighter:\n\nSomething small I want to remember:\n',
  },
];

export const SMART_PROMPTS: string[] = [
  'What situation tested your patience today, and how did you respond?',
  'What is one urge you noticed this week that passed without you acting on it?',
  'Describe a small moment from the last 24 hours that deserves to be remembered.',
  'What have you been telling yourself you will do "when things settle down"?',
  'Where did you spend energy today that did not belong to you?',
  'What would tomorrow look like if you protected your first hour?',
  'Name one habit that is working and one point of friction you can remove.',
  'What is a thought you keep circling back to? Write it plainly, without solving it.',
  'Who did you show up for recently, and what did that cost or give you?',
  'If a friend described your week back to you, what would you notice first?',
  'What are you avoiding, and what is the very next physical step?',
  'List three things that went unspoken today. You do not have to fix them here.',
];

export function pickPromptIndex(previous: number, random: () => number = Math.random): number {
  if (SMART_PROMPTS.length < 2) return 0;
  let next = previous;
  while (next === previous) next = Math.floor(random() * SMART_PROMPTS.length);
  return next;
}
