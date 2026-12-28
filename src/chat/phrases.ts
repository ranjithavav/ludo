// Everything a player can say: Ranjith's voice clips, sorted by the moment they are for, and emoji.
// Nothing else can be sent, so there is no free text to misuse.
export interface Clip { file: string; text: string }
const group = (icon: string, name: string, clips: [file: string, text: string][]) => ({ icon, name, clips: clips.map(([file, text]): Clip => ({ file, text })) });

export const VOICES = [
  group('⚔️', 'You cut a piece', [
    ['01_check_ippo_engane_irikkum', 'ചെക്ക്! ഇപ്പൊ എങ്ങനെ ഇരിക്കും?'],
    ['02_vazhi_maarada_kombana', 'വഴി മാറടാ, കൊമ്പനാ!'],
    ['03_thirichu_veettilottu', 'തിരിച്ച് വീട്ടിലോട്ട് വിട്ടോളൂ!'],
    ['04_sorry_aliya_kaithatti', 'സോറി അളിയാ, കൈതട്ടി പോയതാ!'],
    ['05_ithokke_oru_rasamalle', 'ഇതൊക്കെ ഒരു രസമല്ലേ!'],
  ]),
  group('💔', 'Your piece is cut', [
    ['06_nashoolam_pidichavan', 'നശൂലം പിടിച്ചവൻ!'],
    ['07_nee_theernnada', 'നീ തീർന്നടാ... നീ തീർന്നു!'],
    ['08_kashtamundtto_daivam', 'കഷ്ടമുണ്ട്ട്ടോ, ദൈവം ചോദിക്കും!'],
    ['09_chathichallo_chanthu', 'ചതിച്ചല്ലോ ചന്തു!'],
    ['10_avanippo_vallathum', 'അവനിപ്പോ വല്ലതും കിട്ടുമോ?'],
  ]),
  group('🎲', 'No 6, or stuck', [
    ['11_pakidakku_olamundo', 'ഈ പകിടക്ക് തലയ്ക്ക് ഓളമുണ്ടോ?'],
    ['12_oru_aaru_thaada', 'ഒരു ആറ് താടാ, വെറുതെ മനുഷ്യനെ തല്ലാതെ!'],
    ['13_kudungi_nannayittu', 'കുടുങ്ങി... നന്നായിട്ട് കുടുങ്ങി!'],
    ['14_pani_paaliyallo', 'പണി പാളിയല്ലോ!'],
  ]),
  group('⏰', 'Too slow', [
    ['15_vegam_kalikku_aliya', 'വേഗം കളിക്ക് അളിയാ, നേരം വെളുക്കും!'],
    ['16_avide_urangippoyo', 'അവിടെ ഉറങ്ങിപ്പോയോ?'],
    ['17_aalochichu_kollathe', 'ആലോചിച്ചു കൊല്ലാതെ പെട്ടെന്ന് ഇടടാ!'],
  ]),
  group('👑', 'Winning', [
    ['18_chumma_thee', 'ചുമ്മാ തീ!'],
    ['19_kappu_ingedukku', 'കപ്പ് ഇങ്ങെടുക്ക്!'],
    ['20_nammade_kali_niyamam', 'ഇത് നമ്മടെ കളി, നമ്മടെ നിയമം!'],
    ['21_luck_otthiri_koodippoyi', 'എന്ത് ചെയ്യാം, ലക്ക് ഒത്തിരി കൂടിപ്പോയി!'],
  ]),
];
export const EMOJI = ['😂', '😍', '😎', '😭', '😡', '😮', '🤔', '😴', '🙏', '👏', '👍', '💪', '🔥', '🎉', '🎲', '🏆', '❤️', '💔'];
/** Shown beside the board, one tap away. */
export const QUICK = ['👏', '😂', '😭', '🔥'];

const clips = new Map(VOICES.flatMap(g => g.clips).map(c => [c.text, c.file]));
/** The voice clip with these words, if there is one. */
export const clipFor = (text: string) => clips.get(text);
export const canSay = (text: unknown): text is string => typeof text === 'string' && (clips.has(text) || EMOJI.includes(text));
