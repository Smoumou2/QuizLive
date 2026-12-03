// Quiz d'exemple chargé automatiquement à la première connexion.
const mcq = (text, options, correct, time = 20, double = false) =>
  ({ type: "mcq", text, options, correct: [correct], time, double, image: "" });

export const HANU_QUIZ = {
  title: "Quiz Belgique – Wallonie-Bruxelles – Vietnam",
  theme: { preset: "wb" },
  shuffle: false,
  questions: [
    mcq("Indépendance ! En quelle année la Belgique est-elle née ?", ["1815", "1830", "1848", "1914"], 1),
    mcq("Combien de régions compte la Belgique ?", ["2", "3", "4", "6"], 1),
    mcq("Quelle ville est capitale de la Belgique ET de l'Union européenne ?", ["Anvers", "Liège", "Bruxelles", "Strasbourg"], 2),
    mcq("Depuis quand la Belgique et le Vietnam ont-ils des relations diplomatiques ?", ["1954", "1973", "1986", "1995"], 1),
    mcq("En 2023, la Belgique est le 1er Parlement au monde à reconnaître les victimes…", ["du typhon Yagi", "de la dengue", "de l'agent orange", "de la pollution de l'air"], 2),
    mcq("Résolution sur l'agent orange : combien de députés belges ont voté CONTRE ?", ["0", "12", "48", "134"], 0),
    mcq("Quel animal fier se dresse sur le drapeau de la Wallonie ?", ["Un lion", "Un aigle", "Un ours", "Un coq"], 3),
    mcq("En quelle année la Délégation Wallonie-Bruxelles a-t-elle ouvert ses portes à Hanoï ?", ["1993", "1996", "2002", "2010"], 1),
    mcq("CMP 12 (2025-2027) : combien de projets ont été approuvés ?", ["7", "12", "17", "30"], 2),
    mcq("Avec quelle université belge HANU délivre-t-elle un master en double diplôme ?", ["UCLouvain", "La Sorbonne", "KU Leuven", "Université de Genève"], 0),
    mcq("Difficile ! Quel Belge a inventé le saxophone ?", ["Django Reinhardt", "Adolphe Sax", "Jacques Brel", "Toots Thielemans"], 1, 30, true),
    mcq("Difficile ! Quel savant belge est le père de la théorie du Big Bang ?", ["Albert Einstein", "Edwin Hubble", "Georges Lemaître", "Ernest Solvay"], 2, 30, true),
    mcq("Difficile ! Dans « Le Lotus bleu », dans quel pays Tintin mène-t-il l'enquête ?", ["Japon", "Vietnam", "Inde", "Chine"], 3, 30, true),
    mcq("Difficile ! En quelle année Hanoï a-t-elle accueilli le Sommet de la Francophonie ?", ["1991", "1997", "2004", "2014"], 1, 30, true),
    mcq("Difficile ! Quel est le point culminant de la Belgique ?", ["Mont Kemmel", "Fansipan", "Signal de Botrange", "Mont des Arts"], 2, 30, true),
  ],
};
