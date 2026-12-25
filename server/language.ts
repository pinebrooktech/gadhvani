// Function words and everyday words that tell the two languages apart in a transcript.
const ENGLISH = new Set(
  `a about after again all also am an and any are as ask at away back be because been before big bigger bring brother but buy by call can class come coming could day did do does doing done don't eat eleventh every family father fine for from get give go going good got had happy has have he help her here him his home hospital house how i i'll i'm if in is it it's its just know last late leave like little live long look many market meet morning mother much my name near need never new next night no not now of off ok okay old on one only or our out people place please rain really right school see she should sister so some speak still stop sunday take tell thank thanks that the their them then there they this time to today together told tomorrow too two up us very village visit wait want was water we well went were what when where which who why will with work would year yes yesterday yet you your`.split(' '),
);
const GARHWALI = new Set(
  `aur aundo aun bati bitik baata bhai bhaiji bhaut bhal bhali bhol bholi bhuli bhula bwe byali byoh ch cha chan chaun chau chha chhan chhaun chhe che chho choun chhu chu chhau dagad dagar dagdi gaon gaun gau ghar gaur ge gyai haan hamar hamaar humar hwai hoon hai hain itvaar jandi janu kab kakh kan kanu katga kathga katuk khana khaana ki kilai ku kun kya kyaa log ma maa maan mandir mein mera meri mi myar myaar myaru myaara naam naam ni nahi padhdi pani raundu rehndi rehndu sab ta tai theek thik tu tum tumar tumaar twar tyar tyaar tyaru unk wa woh woon yakh vakh zara jara`.split(' '),
);

/** Whether a transcript is English. Garhwali arrives in Devanagari, in romanized form or misheard. */
export function isEnglish(transcript: string): boolean {
  // Any other script means the speaker was not heard as speaking English.
  if (/[^\u0000-\u024f\u2000-\u206f]/.test(transcript)) return false;
  const words = transcript.toLowerCase().match(/[a-z\u00c0-\u024f']+/g) ?? [];
  const count = (set: Set<string>) => words.filter((word) => set.has(word)).length;
  const english = count(ENGLISH);
  return english > count(GARHWALI) && english >= words.length / 4;
}
