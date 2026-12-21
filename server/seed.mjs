// The sample sky: a made-up account with three school subjects (World War II, Artificial Intelligence and The Solar System,
// the same as GetFlashed's sample), their exams, notes and templates, and 28 topics as stars at the Stars mockup's places. Each star's
// sittings are worked back from the stage it should be in, relative to when it is seeded, so the sky reads the same whenever that is. Live, subjects and exams come from Tidal and notes from Notes;
// only the sample account gets any of this.
import { DAY, starState, sittingScore } from './stars.mjs'
import { subjectSlot } from './sky.mjs'
import { weekStart } from './stats.mjs'
import { ensureSky } from './sky-data.mjs'
import { splitSubjectName } from './tidal-sync.mjs'

const HOUR = 3_600_000
const MINUTE = 60_000

// The sample's colours: its three subjects take the first three, and a subject added to a sample the first one none of
// its subjects has. Light enough to read on the night sky as they are, each its own hue.
export const SAMPLE_COLOURS = [
  '#45e6cf', '#56e896', '#b592ff', '#5cc8ff', '#ffd75e', '#ff8ad8', '#ff8a80', '#7aa2ff', '#d4ec6a', '#e08cff', '#ffb26b', '#ff7aa8',
]
/** The most subjects a sample may have: one for each of its colours. */
export const SAMPLE_SUBJECTS = SAMPLE_COLOURS.length

// In sky slot order: the first takes the big region on the left, the others the two on the right. These subjects have no
// module code, so each is stored as Tidal stores one: the whole name as its code and no name (see splitSubjectName).
const SUBJECTS = [
  ['World War II', '', SAMPLE_COLOURS[0]],
  ['Artificial Intelligence', '', SAMPLE_COLOURS[1]],
  ['The Solar System', '', SAMPLE_COLOURS[2]],
]

// [subject, kind, name, days from today, [hour, minute], minutes long, location, notes]
const EXAMS = [
  ['World War II', 'exam', 'World War II written exam', 30, [9, 30], 90, 'Exam hall to be confirmed',
    'Closed book. Section A short answers, section B two essay questions.'],
  ['The Solar System', 'exam', 'The Solar System written exam', 38, [14, 0], 60, 'Exam hall to be confirmed', 'Answer three questions out of four.'],
  ['Artificial Intelligence', 'coursework', 'Essay on AI in everyday life', 20, [14, 0], null, '', 'About 1,000 words, handed in online.'],
]

const h = (text, level = 2) => ({ type: 'heading', level, text })
const p = (text, keyFact) => ({ type: 'para', text, ...(keyFact ? { keyFact: true } : {}) })
const b = (text, keyFact, depth = 0) => ({ type: 'bullet', text, depth, ...(keyFact ? { keyFact: true } : {}) })

const NOTES = {
  'World War II': [
    ['Lesson 1: Causes of the war', [
      h('Causes of the war'),
      p('The Second World War grew out of the unfinished business of the First, together with the rise of dictators in the 1930s.', true),
      b('The Treaty of Versailles (1919) blamed Germany for the First World War and made it pay reparations and lose territory.', true),
      b('The Great Depression, from 1929, brought mass unemployment and helped extremist parties gain support.'),
      b('Hitler became Chancellor of Germany in January 1933 and soon ruled as a dictator.'),
      b('Hitler broke the treaty by rearming and, in 1936, sending troops into the Rhineland.'),
      b('Mussolini ruled Italy and invaded Ethiopia in 1935.'),
      b('Japan invaded Manchuria in 1931 and later China.'),
      b('The League of Nations had no army and failed to stop any of them.', true),
      h('Appeasement'),
      p("Appeasement was the policy of giving way to Hitler's demands in the hope of avoiding another war.", true),
      b("Britain's prime minister Neville Chamberlain was its best-known supporter."),
      b('In March 1938 Germany joined with Austria in the Anschluss.'),
      b('At Munich in September 1938, Britain and France agreed that Germany could take the Sudetenland from Czechoslovakia.', true),
      b('In March 1939 Hitler took the rest of Czechoslovakia, and appeasement was seen to have failed.'),
    ]],
    ['Lesson 2: The war begins', [
      h('The war begins'),
      p('Germany invaded Poland on 1 September 1939, and Britain and France declared war on Germany two days later.', true),
      b('The Nazi-Soviet Pact of August 1939 was a deal not to fight each other, and it secretly divided Poland between them.', true),
      b('Blitzkrieg means "lightning war": fast attacks by tanks, supported by aircraft and infantry.', true),
      b('The Soviet Union invaded eastern Poland on 17 September 1939.'),
      b('In the Phoney War, from late 1939 to spring 1940, there was little fighting on the Western Front.'),
      b('In April 1940 Germany invaded Denmark and Norway.'),
      b('In May 1940 Germany attacked France through the Ardennes, and France fell in June.'),
      b('Between 26 May and 4 June 1940 about 338,000 Allied soldiers were rescued from Dunkirk.'),
    ]],
    ['Lesson 3: Britain stands alone', [
      h('Battle of Britain'),
      p('The Battle of Britain was fought in the air over southern England from July to October 1940, as Germany tried to win control of the skies.', true),
      b('Germany needed air superiority before it could attempt an invasion, known as Operation Sea Lion.', true),
      b('The RAF flew Spitfires and Hurricanes against the German Luftwaffe.'),
      b('Radar warned of attacks early, so fighters could be sent where they were needed.', true),
      b('Winston Churchill, who became Prime Minister in May 1940, praised the pilots as "the few".'),
      b('Germany lost the battle and Sea Lion was put off.'),
      h('The Blitz'),
      p('The Blitz was the German bombing of British cities, from September 1940 to May 1941.', true),
      b('London was bombed for 57 nights in a row.'),
      b('People sheltered in Anderson shelters in gardens and in Underground stations.'),
      b('Many children were evacuated from cities to the countryside.', true),
      b('Other cities hit included Coventry, Liverpool and Birmingham.'),
    ]],
    ['Lesson 4: The war widens', [
      h('Operation Barbarossa'),
      p("Operation Barbarossa was Germany's surprise invasion of the Soviet Union, launched on 22 June 1941.", true),
      b('It broke the Nazi-Soviet Pact and opened the Eastern Front.', true),
      b('About three million German troops took part, the biggest invasion force in history.'),
      b('The German army came within sight of Moscow in December 1941 but was stopped by the Soviet defence and the freezing winter.'),
      b('Britain and the Soviet Union became allies.'),
      b('The Eastern Front became the largest and bloodiest battlefield of the war.'),
      h('Pearl Harbor'),
      p('On 7 December 1941 Japan launched a surprise air attack on the American naval base at Pearl Harbor in Hawaii.', true),
      b('More than 2,400 Americans were killed.'),
      b('The attack was meant to cripple the US Pacific Fleet while Japan seized land in South-East Asia.'),
      b('The United States declared war on Japan the next day.'),
      b('Germany and Italy declared war on the United States on 11 December.', true),
      b('Until then the USA had stayed out, though it had been supplying Britain under Lend-Lease.'),
      b('Japan also attacked British territory such as Hong Kong and Malaya at about the same time.'),
    ]],
    ['Lesson 5: Turning points', [
      h('Stalingrad'),
      p('The Battle of Stalingrad, from August 1942 to February 1943, was a turning point on the Eastern Front.', true),
      b('Germany tried to take the city on the River Volga to cut the Soviet Union off from the oil of the Caucasus.'),
      b('The fighting was street by street and house by house.'),
      b('In November 1942 the Red Army surrounded the German Sixth Army.'),
      b('The Sixth Army, under General Paulus, surrendered in February 1943.', true),
      b('Around 90,000 German soldiers were taken prisoner.'),
      b('After Stalingrad the German army was pushed back for the rest of the war.'),
      h('D-Day'),
      p('D-Day, 6 June 1944, was the Allied invasion of Normandy in German-occupied France.', true),
      b('Operation Overlord was commanded by General Eisenhower.', true),
      b('The five landing beaches were Utah, Omaha, Gold, Juno and Sword.', true),
      b('About 156,000 troops landed on the first day, with support from ships and aircraft.'),
    ]],
    ['Lesson 6: The home front', [
      h('The home front'),
      p('The home front was everything that happened in Britain away from the fighting, as the whole country was organised for war.', true),
      b('Food rationing began in January 1940, and petrol and clothes were rationed too, so everyone got a fair share.'),
      b('Ration books were used to buy food, and Dig for Victory encouraged people to grow their own.', true),
      b("Women took over jobs in factories and on farms, and many joined the Women's Land Army and the services."),
      b('Air raid wardens enforced the blackout so that no light could guide bombers.'),
      b('Conscription called up men for the armed forces, and the Bevin Boys worked in the coal mines.'),
      b('Posters such as "Careless Talk Costs Lives" reminded people to keep secrets.'),
    ]],
    ['Lesson 7: The war in the Pacific', [
      h('The war in the Pacific'),
      p('After Pearl Harbor, Japan swept through South-East Asia and the Pacific islands, and the Allies fought back island by island.', true),
      b('Singapore, a major British base, fell to Japan in February 1942.'),
      b('At the Battle of Midway in June 1942 the US Navy sank four Japanese aircraft carriers.', true),
      b('Midway was the turning point of the war in the Pacific.'),
      b('The Americans used island hopping, taking some islands and bypassing others.'),
      b('Guadalcanal, fought from August 1942 to February 1943, was the first big Allied land offensive against Japan.'),
      b('Japanese kamikaze pilots crashed planes loaded with explosives into Allied ships from late 1944.'),
      b('Prisoners of war held by Japan were forced to work on projects such as the Burma Railway.'),
    ]],
    ['Lesson 8: Ending the war', [
      h('Ending the war'),
      p('The war in Europe ended in the spring of 1945 and the war against Japan ended that summer.', true),
      b('Hitler killed himself on 30 April 1945 as Soviet troops closed in on Berlin.'),
      b('Germany surrendered, and 8 May 1945 was celebrated as VE Day.', true),
      b('The US dropped atomic bombs on Hiroshima on 6 August and Nagasaki on 9 August 1945.', true),
      b('Japan announced its surrender on 15 August, and the surrender was signed on 2 September 1945.'),
      b('About 70 to 85 million people died in the war, the deadliest conflict in history.'),
    ]],
  ],
  'Artificial Intelligence': [
    ['Lesson 1: What is AI?', [
      h('A short history'),
      p('Artificial intelligence (AI) is the science of making machines do things that would need intelligence if a person did them.', true),
      b('John McCarthy coined the term "artificial intelligence" in the proposal for the 1956 Dartmouth workshop.', true),
      b('Early programs in the 1950s and 60s could play draughts and prove simple theorems.'),
      b('Progress slowed and funding dried up in the "AI winters" of the 1970s and the late 1980s.'),
      b("In 1997 IBM's Deep Blue beat the world chess champion Garry Kasparov.", true),
      b("In 2016 DeepMind's AlphaGo beat Lee Sedol at the board game Go."),
      b('Since about 2012, deep learning, with more data and faster hardware, has driven rapid progress.'),
      h('The Turing test'),
      p('In 1950 Alan Turing asked whether machines can think, and proposed a test to settle it.', true),
      b('In the test a human judge chats by text with a hidden human and a hidden machine.', true),
      b('If the judge cannot reliably tell which is the machine, the machine passes.', true),
      b('Turing called it the imitation game.'),
      b('It tests behaviour, not whether the machine really understands.'),
      b('Critics such as John Searle argued, with his Chinese room thought experiment, that passing would not prove understanding.'),
    ]],
    ['Lesson 2: Machine learning', [
      h('What is machine learning?'),
      p('Machine learning is a way of building software that learns patterns from data instead of following rules written by hand.', true),
      b('A model is what is learnt: a function that turns inputs into predictions.'),
      b('A spam filter learns from many emails already marked as spam or not spam.'),
      h('Types of machine learning'),
      p('There are three main types of machine learning.', true),
      b('Supervised learning learns from labelled examples, such as photos already marked as cat or dog.', true),
      b('Unsupervised learning finds structure in unlabelled data, such as grouping similar customers.'),
      b('Reinforcement learning learns by trial and error, using rewards and penalties.'),
    ]],
    ['Lesson 3: Neural networks', [
      h('Neural networks'),
      p('A neural network is a model made of layers of simple connected units, whose connection strengths (weights) are adjusted during training.', true),
      b('Each unit adds up its weighted inputs and passes the result through an activation function.', true),
      b('There is an input layer, one or more hidden layers and an output layer.'),
      b('A network with many hidden layers is called a deep neural network.'),
      b('The design was loosely inspired by neurons in the brain.'),
      b('Convolutional networks are used for images, and transformers for text.'),
    ]],
    ['Lesson 4: Training a model', [
      h('Training a model'),
      p("Training adjusts a model's weights so that its predictions get closer to the right answers.", true),
      b('A loss function measures how wrong the predictions are.', true),
      b('Gradient descent repeatedly adjusts the weights to reduce the loss: new weight = weight - (learning rate x gradient of the loss).'),
      b('The learning rate sets the size of each step: too big and training overshoots, too small and it is very slow.'),
      b('Backpropagation works out how much each weight contributed to the error, so gradient descent can update it.', true),
      b('Data is split into a training set to learn from, a validation set to tune the model and a test set to judge it at the end.', true),
      b('Overfitting is when a model learns its training data too closely and does badly on new data.', true),
      b('Ways to reduce overfitting include more data, a simpler model and stopping training early.'),
    ]],
    ['Lesson 5: AI in the world', [
      h('Large language models'),
      p('A large language model (LLM) is a neural network trained on huge amounts of text to predict the next word.', true),
      b('Text is split into tokens, which are small pieces of words.'),
      b('Most LLMs use the transformer design, introduced in 2017.'),
      b('Chatbots such as ChatGPT are built by training an LLM further to follow instructions and be helpful.'),
      b('A model can state wrong things confidently, which is called hallucination.', true),
      b('An LLM only knows what was in its training data, up to a cutoff date.'),
      b('The prompt is the text you give the model, and it can only look at a limited amount of text at once, called its context window.'),
      b('Answers should be checked against reliable sources.'),
      h('Bias and fairness'),
      p('A model can be unfair if the data it learns from is unfair.', true),
      b("Bias in the training data is copied into the model's predictions.", true),
      b('A hiring tool trained on past decisions can repeat past discrimination.'),
      b('Facial recognition has been found to work less well for some groups of people than others.'),
      b('Fixes include more representative data and testing the results for each group.'),
      b('Privacy is another concern, because models may be trained on personal data.'),
      b('Important decisions, such as loans, should be explained and open to challenge by a person.'),
    ]],
  ],
  'The Solar System': [
    ['Lesson 1: The Sun', [
      h('The Sun'),
      p('The Sun is a star at the centre of the Solar System, and it holds everything else in orbit with its gravity.', true),
      b('It is about 150 million km from Earth, and its light takes about eight minutes to reach us.', true),
      b('It is made mostly of hydrogen and helium.'),
      b('Nuclear fusion in its core turns hydrogen into helium and releases energy.', true),
      b('The Sun contains about 99.8% of the mass of the whole Solar System.'),
      b('The surface is about 5,500 degrees Celsius and the core about 15 million degrees.'),
    ]],
    ['Lesson 2: The inner planets', [
      h('The rocky planets'),
      p('The four planets closest to the Sun, Mercury, Venus, Earth and Mars, are small and rocky.', true),
      b('Mercury is the closest planet to the Sun and the smallest planet.', true),
      b('Venus is the hottest planet, at about 465 degrees Celsius, because its thick atmosphere traps heat.', true),
      b('Earth is the only planet known to have life and liquid water on its surface.'),
      b('Mars is red because of iron oxide, or rust, in its soil.'),
      b('Mars has the tallest volcano in the Solar System, Olympus Mons.'),
      b('Venus spins backwards compared with most planets.'),
      b('Earth takes about 365.25 days to orbit the Sun, so we add a leap day every four years.', true),
    ]],
    ['Lesson 3: The Moon', [
      h('The Moon'),
      p("The Moon is Earth's only natural satellite, and it orbits Earth about once every 27 days.", true),
      b('It takes about 29.5 days to go through all its phases, from one new moon to the next.', true),
      b('The same side of the Moon always faces Earth.', true),
      b('Its gravity pulls on the oceans and causes the tides.', true),
      b('A solar eclipse happens when the Moon passes between the Sun and Earth.'),
      b('Neil Armstrong was the first person to walk on the Moon, in July 1969.'),
    ]],
    ['Lesson 4: The outer planets', [
      h('The outer planets'),
      p('Jupiter, Saturn, Uranus and Neptune are the four outer planets, and they are all much bigger than Earth.', true),
      b('Jupiter and Saturn are gas giants, made mostly of hydrogen and helium.', true),
      b('Uranus and Neptune are ice giants, with more water, ammonia and methane inside.'),
      b('Jupiter is the largest planet, with about two and a half times the mass of all the others put together.', true),
      b('The Great Red Spot on Jupiter is a storm that has lasted for hundreds of years.'),
      b('Saturn has the most spectacular rings, made of ice and rock.'),
      b('Uranus is tipped on its side as it orbits the Sun.'),
      b('Neptune is the farthest planet from the Sun and has the strongest winds.'),
    ]],
    ['Lesson 5: Gravity and orbits', [
      h('Gravity and orbits'),
      p('Gravity is the force of attraction between any two objects with mass.', true),
      b("Newton's law of gravitation is F = G m1 m2 / r^2, where r is the distance between the masses.", true),
      b('The force gets weaker as the distance grows: double the distance and the force is four times smaller.'),
      b('Planets orbit the Sun because its gravity keeps pulling them into a curved path.'),
      b("Planets closer to the Sun move faster, so Mercury's year is only 88 days."),
    ]],
    ['Lesson 6: Stars and black holes', [
      h('The life of a star'),
      p('A star is born in a cloud of gas and dust called a nebula, which gravity pulls together.', true),
      b('Fusion starts when the core gets hot enough, and the star shines for billions of years.'),
      b('A star like the Sun swells into a red giant and ends as a white dwarf.', true),
      b('A much more massive star ends in a huge explosion called a supernova.', true),
      b('A supernova leaves behind a neutron star or a black hole.'),
      h('Black holes'),
      p('A black hole is a region of space where gravity is so strong that nothing, not even light, can escape.', true),
      b('The boundary around it, beyond which nothing can return, is called the event horizon.', true),
      b('Many black holes form when a massive star collapses at the end of its life.'),
      b('There is a supermassive black hole at the centre of our galaxy, the Milky Way.'),
    ]],
    ['Lesson 7: Asteroids and comets', [
      h('Asteroids and comets'),
      p('Asteroids and comets are leftovers from the formation of the Solar System about 4.6 billion years ago.', true),
      b('Most asteroids are rocky and lie in the asteroid belt between Mars and Jupiter.', true),
      b('Ceres is the largest object in the asteroid belt and counts as a dwarf planet.'),
      b('Pluto was reclassified as a dwarf planet in 2006.', true),
      b('Comets are balls of ice and dust that come from the cold outer Solar System.'),
      b('When a comet nears the Sun its ice turns to gas, forming a glowing tail that points away from the Sun.', true),
      b("Halley's Comet comes back about every 76 years, and is next due in 2061."),
      b("A meteor is the streak of light made when a piece of space rock burns up in Earth's atmosphere."),
    ]],
  ],
}

// [title, subject, [prompt, answer]...]
const TEMPLATES = [
  ['Key terms', 'Artificial Intelligence', [
    ['Algorithm', 'A set of step-by-step instructions for solving a problem.'],
    ['Dataset', 'A collection of examples a model learns from or is tested on.'],
    ['Feature', 'An input measurement the model uses, such as a pixel value or a word count.'],
    ['Label', 'The correct answer attached to a training example.'],
    ['Weight', 'A number inside a model that is adjusted during training.'],
    ['Inference', 'Using a trained model to make a prediction on new data.'],
    ['Generative AI', 'AI that creates new content, such as text, images or music.'],
    ['Narrow AI', 'AI that does one task well, unlike general AI, which would match people across many tasks.'],
  ]],
  ['Planet facts', 'The Solar System', [
    ['Mercury', 'The smallest planet and the closest to the Sun.'],
    ['Venus', 'The hottest planet, wrapped in thick clouds.'],
    ['Earth', 'The only planet known to have life.'],
    ['Mars', 'The red planet, with the tallest volcano in the Solar System.'],
    ['Jupiter', 'The largest planet, a gas giant with a Great Red Spot.'],
    ['Saturn', 'The gas giant with the most spectacular rings.'],
    ['Uranus', 'An ice giant that spins on its side.'],
    ['Neptune', 'The farthest planet, an ice giant with the strongest winds in the Solar System.'],
  ]],
]

// Every star: [name, subject, source, headings (null for all of it), x, y, history or null when not lit yet]. The mockup
// gives the places; the history gives the stage. A history lists its sittings as [days after the one before, rounds,
// minutes], each round f (full), m (on the points just missed) or h (with hints) with the number of points got, and
// says where the last sitting falls: `ago` days before now, so the star has `left` days of life, so it went supernova
// `nova` hours ago, or as this week's sitting number `week` (0 the oldest of five). Sittings before this week end more
// than seven days ago, whatever day it is. `seen`: the user has been shown its supernova.
const STARS = [
  ['D-Day', 'World War II', 'Lesson 5: Turning points', ['D-Day'], 560, 520,
    { at: { left: 2.2 }, s: [[0, 'f2 f3'], [6, 'f4'], [12, 'f4'], [20, 'f2 m1']] }],
  ['Stalingrad', 'World War II', 'Lesson 5: Turning points', ['Stalingrad'], 430, 420,
    { at: { week: 4 }, s: [[0, 'f2 m1 f4'], [5, 'f5 f6'], [9, 'f6'], [19, 'f4 f6', 31]] }],
  ['Causes of the war', 'World War II', 'Lesson 1: Causes of the war', ['Causes of the war'], 300, 330,
    { at: { ago: 8 }, s: [[0, 'f5 f7'], [4, 'f7 f8'], [11, 'f8'], [23, 'f7']] }],
  ['The Blitz', 'World War II', 'Lesson 3: Britain stands alone', ['The Blitz'], 240, 760,
    { at: { week: 1 }, s: [[0, 'f3 f5'], [5, 'f4 f5'], [8, 'f5'], [16, 'f4 f5', 22]] }],
  ['Barbarossa', 'World War II', 'Lesson 4: The war widens', ['Operation Barbarossa'], 520, 330,
    { at: { ago: 7.5 }, s: [[0, 'f3 f5'], [6, 'f6'], [12, 'f6'], [24, 'f4']] }],
  ['The war begins', 'World War II', 'Lesson 2: The war begins', null, 650, 400,
    { at: { ago: 11 }, s: [[0, 'f5 f6'], [5, 'f7 f8'], [9, 'f8'], [26, 'f6']] }],
  ['Battle of Britain', 'World War II', 'Lesson 3: Britain stands alone', ['Battle of Britain'], 400, 820,
    { at: { ago: 10 }, s: [[0, 'f4 f5'], [6, 'f6'], [11, 'f6'], [22, 'f5']] }],
  ['Appeasement', 'World War II', 'Lesson 1: Causes of the war', ['Appeasement'], 200, 470,
    { at: { ago: 12 }, s: [[0, 'f2 f3'], [5, 'f4 f5'], [7, 'f5'], [16, 'f3 m1']] }],
  ['The home front', 'World War II', 'Lesson 6: The home front', null, 700, 640,
    { at: { nova: 9 * 24 }, seen: true, s: [[0, 'f3 f5'], [9, 'f4 m1 f5']] }],
  ['The Pacific war', 'World War II', 'Lesson 7: The war in the Pacific', null, 330, 640, null],
  ['Ending the war', 'World War II', 'Lesson 8: Ending the war', null, 540, 760, null],
  ['Pearl Harbor', 'World War II', 'Lesson 4: The war widens', ['Pearl Harbor'], 760, 520, null],

  ['Machine learning', 'Artificial Intelligence', 'Lesson 2: Machine learning', ['What is machine learning?', 'Types of machine learning'], 1060, 220,
    { at: { week: 3 }, s: [[0, 'f3 f5'], [6, 'f5 f7'], [8, 'f7'], [40, 'f5 m2 f7', 48]] }],
  ['A short history', 'Artificial Intelligence', 'Lesson 1: What is AI?', ['A short history'], 1160, 130,
    { at: { ago: 8 }, s: [[0, 'f4 f6'], [7, 'f7'], [13, 'f7'], [20, 'f5']] }],
  ['The Turing test', 'Artificial Intelligence', 'Lesson 1: What is AI?', ['The Turing test'], 1100, 390,
    { at: { ago: 12 }, s: [[0, 'f4 f5'], [4, 'f6'], [14, 'f6'], [21, 'f3 f4']] }],
  ['Neural networks', 'Artificial Intelligence', 'Lesson 3: Neural networks', ['Neural networks'], 1260, 300,
    { at: { nova: 3 }, s: [[0, 'f3 f4'], [5, 'f6'], [10, 'f6'], [25, 'f3 m1']] }],
  ['Training a model', 'Artificial Intelligence', 'Lesson 4: Training a model', null, 1400, 150,
    { at: { nova: 21 * 24 }, seen: true, s: [[0, 'f2 m1 f4']] }],
  ['Key terms', 'Artificial Intelligence', 'Key terms', null, 960, 330, null],
  ['Bias and fairness', 'Artificial Intelligence', 'Lesson 5: AI in the world', ['Bias and fairness'], 1300, 450, null],
  ['Language models', 'Artificial Intelligence', 'Lesson 5: AI in the world', ['Large language models'], 1440, 330, null],

  ['The Sun', 'The Solar System', 'Lesson 1: The Sun', null, 1300, 700,
    { at: { week: 0 }, s: [[0, 'f4 f6'], [6, 'f6'], [10, 'f6'], [7.5, 'f6', 12]] }],
  ['Planet facts', 'The Solar System', 'Planet facts', null, 1080, 800,
    { at: { week: 2 }, s: [[0, 'f5 f7'], [4.5, 'f7 f8'], [10, 'f7'], [10, 'f8', 17]] }],
  ['Rocky planets', 'The Solar System', 'Lesson 2: The inner planets', ['The rocky planets'], 1180, 620,
    { at: { ago: 7.5 }, s: [[0, 'f3 f5'], [5, 'f7'], [12, 'f8'], [22, 'f5 f6']] }],
  ['The Moon', 'The Solar System', 'Lesson 3: The Moon', null, 1200, 860,
    { at: { ago: 9 }, s: [[0, 'f4 f5'], [4, 'f6'], [9, 'f6'], [25, 'f5']] }],
  ['Outer planets', 'The Solar System', 'Lesson 4: The outer planets', null, 1020, 640,
    { at: { ago: 21 }, s: [[0, 'f5 f7 f8'], [6, 'f7 f8'], [13, 'f8']] }],
  ['Gravity', 'The Solar System', 'Lesson 5: Gravity and orbits', null, 960, 880,
    { at: { ago: 14 }, s: [[0, 'f3 f4'], [8, 'f5'], [10, 'f5'], [30, 'f3']] }],
  ['Black holes', 'The Solar System', 'Lesson 6: Stars and black holes', ['Black holes'], 1400, 820,
    { at: { left: 4.2 }, s: [[0, 'f2 f3'], [7, 'f4'], [14, 'f3 m1']] }],
  ['Comets', 'The Solar System', 'Lesson 7: Asteroids and comets', null, 1440, 640, null],
]

// ---------- points, as the page makes them (src/lib/points.ts) ----------

function sentences(text) {
  return text.split(/(?<=[.!?])\s+(?=[A-Z0-9'"(])/).map(s => s.trim()).filter(Boolean)
}

export function notePoints(title, blocks, headings) {
  const ranges = []
  blocks.forEach((bl, i) => {
    if (bl.type !== 'heading') return
    let end = blocks.findIndex((x, j) => j > i && x.type === 'heading' && x.level <= bl.level)
    if (end < 0) end = blocks.length
    ranges.push({ index: i, text: bl.text, end })
  })
  const keep = i => !headings || ranges.some(r => headings.includes(r.text) && i > r.index && i < r.end)
  const points = []
  let heading = title
  blocks.forEach((bl, i) => {
    if (bl.type === 'heading') { heading = bl.text; return }
    if (!keep(i)) return
    if (bl.type === 'image') { points.push({ id: `b${i}`, kind: 'whole', heading, text: bl.caption || 'Picture', image: bl.src }); return }
    const parts = bl.type === 'para' ? sentences(bl.text) : [bl.text]
    parts.forEach((t, j) => points.push({ id: parts.length > 1 ? `b${i}s${j}` : `b${i}`, kind: 'text', heading, text: t }))
  })
  return points
}

function templatePoints(prompts) {
  return prompts.flatMap(([prompt, answer], i) => sentences(answer).map((t, j) => ({ id: `p${i}s${j}`, kind: 'text', heading: prompt, text: t })))
}

// ---------- histories ----------

// 'f2 m1 f4' as rounds.
const parseRounds = text => text.split(' ').map(r => ({ kind: { f: 'full', m: 'missed', h: 'hints' }[r[0]], got: Number(r.slice(1)) }))

// A stable number in [0, 1) from text, so a topic's hard points are the same ones each time.
function unit(text) {
  let x = 2166136261
  for (let i = 0; i < text.length; i++) x = Math.imul(x ^ text.charCodeAt(i), 16777619)
  return (x >>> 0) / 4294967296
}

// A round's marks: the `got` easiest of the points it covers. Each point's difficulty is fixed for its topic, with a
// little wobble from round to round, so the most missed points read true.
function marks(topic, points, got, salt) {
  if (got > points.length) throw new Error(`${topic}: ${got} got of ${points.length}`)
  const order = points.map(pt => ({ id: pt.id, d: unit(topic + pt.id) + 0.3 * unit(salt + pt.id) })).sort((a, b) => a.d - b.d)
  return Object.fromEntries(order.map((o, i) => [o.id, i < got ? 1 : 0]))
}

// This week's five sittings end at ordinary hours in the week so far, newest last; early on a Monday, before there are
// five such times, they share out what there is of the week.
const HOURS = [[9, 0], [11, 0], [14, 0], [16, 30], [19, 0], [21, 30]]
function weekTimes(now, n) {
  const start = weekStart(now)
  const times = []
  for (const day = new Date(start); day.getTime() < now; day.setDate(day.getDate() + 1)) {
    for (const [hh, mm] of HOURS) {
      const t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hh, mm).getTime()
      if (t <= now - 30 * MINUTE) times.push(t)
    }
  }
  if (times.length >= n) return times.slice(-n)
  return Array.from({ length: n }, (_, i) => Math.round(start + ((now - start) * (i + 1)) / (n + 1)))
}

// When each sitting of a history ended: the gaps between them as given, the last one where its anchor puts it.
function timeHistory(history, pointCount, now, week) {
  let t = 0
  const sittings = history.s.map(([gap, rounds, minutes]) => ({ t: (t += gap), rounds: parseRounds(rounds), minutes }))
  const last = sittings[sittings.length - 1]
  const scores = sittings.map(s => sittingScore({ ended: s.t * DAY }, s.rounds.map(r => ({ ...r, total: pointCount }))))
  const right = starState(scores, last.t * DAY) // just after the last sitting: life is its best round
  const lasts = right.life * right.lifeDays // days from the last sitting to its supernova
  const { ago, left, nova, week: k } = history.at
  const end = k != null ? week[k]
    : now - DAY * (ago ?? (left != null ? lasts - left : lasts + nova / 24))
  return sittings.map(s => ({ ...s, ended: Math.round(end - (last.t - s.t) * DAY) }))
}

// ---------- the sample ----------

// Fills a new, empty account with the sample sky as it stands at `now`.
export function seedSample(db, accountId, now) {
  const insert = (sql, ...params) => Number(db.run(sql, ...params).lastInsertRowid)
  db.tx(() => {
    const subject = {}
    SUBJECTS.forEach(([code, name, colour], slot) => {
      const { cx, cy, r } = subjectSlot(slot)
      subject[code] = insert('insert into subjects (account_id, code, name, colour, slot, sky_cx, sky_cy, sky_r) values (?, ?, ?, ?, ?, ?, ?, ?)',
        accountId, code, name, colour, slot, cx, cy, r)
    })

    const today = new Date(now)
    for (const [code, kind, name, inDays, [hh, mm], durationMin, location, notes] of EXAMS) {
      const at = new Date(today.getFullYear(), today.getMonth(), today.getDate() + inDays, hh, mm).getTime()
      db.run('insert into exams (account_id, subject_id, kind, name, at, location, notes, duration_min) values (?, ?, ?, ?, ?, ?, ?, ?)',
        accountId, subject[code], kind, name, at, location, notes, durationMin)
    }

    const sources = {}
    const written = now - 90 * DAY
    for (const [code, list] of Object.entries(NOTES)) {
      for (const [title, blocks] of list) {
        const id = insert(`insert into sources (account_id, subject_id, kind, title, content, item_count, created, updated) values (?, ?, 'note', ?, ?, ?, ?, ?)`,
          accountId, subject[code], title, JSON.stringify({ blocks }), blocks.length, written, written)
        sources[title] = { id, kind: 'note', points: headings => notePoints(title, blocks, headings) }
      }
    }
    for (const [title, code, prompts] of TEMPLATES) {
      const content = { prompts: prompts.map(([prompt, answer]) => ({ prompt, answer })) }
      const id = insert(`insert into sources (account_id, subject_id, kind, title, content, item_count, created, updated) values (?, ?, 'template', ?, ?, ?, ?, ?)`,
        accountId, subject[code], title, JSON.stringify(content), content.prompts.length, written, written)
      sources[title] = { id, kind: 'template', points: () => templatePoints(prompts) }
    }

    const week = weekTimes(now, 5)
    STARS.forEach(([name, code, sourceTitle, headings, x, y, history], i) => {
      const source = sources[sourceTitle]
      const points = source.points(headings)
      const sittings = history ? timeHistory(history, points.length, now, week) : []
      const created = sittings.length ? sittings[0].ended - 2 * DAY : now - (3 + (i % 9)) * DAY
      const selection = source.kind === 'note' ? { note: source.id, headings } : { prompts: null }
      const topicId = insert(`insert into topics (account_id, subject_id, source_id, source_kind, name, selection, points, point_count, created, updated, sky_x, sky_y)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, accountId, subject[code], source.id, source.kind, name, JSON.stringify(selection),
      JSON.stringify(points), points.length, created, sittings.length ? sittings[sittings.length - 1].ended : created, x, y)

      const scores = []
      sittings.forEach((s, k) => {
        const minutes = s.minutes ?? Math.round(5 + 6 * s.rounds.length + 5 * unit(`${name}${k}`))
        const started = s.ended - minutes * MINUTE
        const sittingId = insert('insert into sittings (account_id, topic_id, started, ended, seconds) values (?, ?, ?, ?, ?)',
          accountId, topicId, started, s.ended, minutes * 60)
        let missed = points
        const rows = s.rounds.map((r, j) => {
          const over = r.kind === 'missed' ? missed : points
          const result = marks(name, over, r.got, `${k}.${j}`)
          missed = over.filter(pt => !result[pt.id])
          const row = { kind: r.kind, got: r.got, total: over.length, created: started + Math.round(((j + 1) / s.rounds.length) * minutes * MINUTE) }
          db.run(`insert into rounds (sitting_id, n, kind, mode, attempt, results, got, total, created) values (?, ?, ?, 'typed', '', ?, ?, ?, ?)`,
            sittingId, j + 1, row.kind, JSON.stringify(result), row.got, row.total, row.created)
          return row
        })
        scores.push(sittingScore({ ended: s.ended }, rows))
      })
      if (history?.seen) {
        db.run('update topics set nova_seen_at = ? where id = ?', starState(scores, now).novaAt + 6 * HOUR, topicId)
      }
    })
  })
}

/**
 * A subject added to a sample in New topic (`whole`, its name tidied and checked): made in Blank only, never in Tidal,
 * split into code and name as Tidal's are, in the first of the sample's colours none of its subjects has. A name the same
 * as one of its subjects' whole names, compared as Tidal compares names (any case), gives that subject back. Resolves to
 * { id } or, past SAMPLE_SUBJECTS, { status, error }.
 */
export function addSampleSubject(db, accountId, whole) {
  const subjects = db.all('select id, code, name, colour from subjects where account_id = ?', accountId)
  const same = subjects.find(s => (s.name ? `${s.code} ${s.name}` : s.code).toLowerCase() === whole.toLowerCase())
  if (same) return { id: same.id }
  if (subjects.length >= SAMPLE_SUBJECTS) return { status: 409, error: `The sample can have up to ${SAMPLE_SUBJECTS} subjects.` }
  const used = new Set(subjects.map(s => s.colour))
  const colour = SAMPLE_COLOURS.find(c => !used.has(c)) ?? SAMPLE_COLOURS[subjects.length % SAMPLE_COLOURS.length]
  const { code, name } = splitSubjectName(whole)
  const id = Number(db.run('insert into subjects (account_id, code, name, colour) values (?, ?, ?, ?)', accountId, code, name, colour).lastInsertRowid)
  ensureSky(db, accountId)
  return { id }
}
