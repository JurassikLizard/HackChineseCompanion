// Seed data for the in-browser DEMO adapter.
// Word entries, sentences, step schemas and statistics values are modelled on the
// sanitised examples in the workspace documentation (DATA_MODELS.md, REQUEST_EXAMPLES.md).
// Everything here is clearly labelled "Demo data" in the UI and never touches Hack Chinese.

import { addDays, round, seededRandom } from './util.js';

/* ------------------------------------------------------------------ */
/* Review schemas — copied from the observed /study props (see docs)   */
/* ------------------------------------------------------------------ */

const SCHEMA_KEYS = [
  'character', 'pinyin', 'word_audio', 'sentence_audio', 'english', 'sentence',
  'sentence_cn', 'sentence_en', 'note', 'q_pinyin', 'q_pinyin_from_english',
  'q_pinyin_confirm', 'q_english', 'q_english_confirm', 'you_forgot',
  'r_no_think_so', 'r_no_yes', 'q_do_you_know', 'q_do_you_know_confirm',
];

function step(flags) {
  const out = {};
  for (const key of SCHEMA_KEYS) out[key] = false;
  return { ...out, ...flags };
}

export const REVIEW_SCHEMA = [
  step({ character: true, q_pinyin: true, r_no_think_so: true }),
  step({ character: true, pinyin: true, word_audio: true, q_pinyin_confirm: true, r_no_yes: true }),
  step({ character: true, pinyin: true, q_english: true, r_no_think_so: true }),
  step({
    character: true, pinyin: true, english: true, sentence: true, sentence_cn: true,
    sentence_en: true, note: true, q_english_confirm: true, r_no_yes: true,
  }),
];

export const NEW_SCHEMA = REVIEW_SCHEMA.map((s) => ({ ...s }));

export const PRODUCTION_SCHEMA = [
  step({ english: true, q_pinyin_from_english: true, r_no_think_so: true }),
  step({
    character: true, pinyin: true, word_audio: true, english: true,
    r_no_yes: true, q_do_you_know_confirm: true,
  }),
];

export const CUSTOM_TONE_COLORS = { 1: '#E30000', 2: '#01B31C', 3: '#150FF0', 4: '#8800BF', 5: '#777777' };

/* ------------------------------------------------------------------ */
/* Vocabulary                                                          */
/* ------------------------------------------------------------------ */
// status: weak (due now) | strong (scheduled in the future)
// hist: [lifetimeFailTotal, lifetimeSuccessTotal, retentionRate, longestPeriodRemembered]
// Words with the highest `overdue` are served first, which reproduces the observed
// card order of session 2329931 followed by session 2329812.

const VOCAB = [
  // --- session 2329931 cards (third HAR) ---
  {
    id: 133326, s: '唱歌', py: 'chàng gē', tpy: 'chang ge', tones: '41',
    defs: ['to sing a song'],
    sent: [535, '我唱歌不好听。', 'Wǒ chànggē bù hǎotīng.', "I can't sing well.", '我唱歌不好聽。'],
    status: 'weak', overdue: 108, interval: 24, hist: [3, 1, 25, 9.5],
  },
  {
    id: 184840, s: '知道', py: 'zhī dào', tpy: 'zhi dao', tones: '14',
    defs: ['to know', 'to be aware of'],
    sent: [238, '我不知道他的名字。', 'Wǒ bù zhīdào tā de míngzi.', "I don't know his name.", '我不知道他的名字。'],
    status: 'weak', overdue: 95, interval: 18, hist: [3, 2, 33, 6.8],
  },
  {
    id: 214489, s: '钱', t: '錢', py: 'qián', tpy: 'qian', tones: '2',
    defs: ['money', 'coin'],
    sent: [412, '这本书多少钱？', 'Zhè běn shū duōshao qián?', 'How much is this book?', '這本書多少錢？'],
    status: 'weak', overdue: 90, interval: 16, hist: [3, 3, 43, 6.8],
  },
  {
    id: 180673, s: '生日', py: 'shēng rì', tpy: 'sheng ri', tones: '14',
    defs: ['birthday'],
    sent: [468, '今天是我的生日。', 'Jīntiān shì wǒ de shēngrì.', 'Today is my birthday.', '今天是我的生日。'],
    status: 'weak', overdue: 84, interval: 22, hist: [1, 3, 67, 8.2],
  },
  {
    id: 180808, s: '生病', py: 'shēng bìng', tpy: 'sheng bing', tones: '14',
    defs: ['to fall ill', 'to get sick'],
    sent: [473, '他昨天生病了，没来上课。', 'Tā zuótiān shēngbìng le, méi lái shàngkè.', "He got sick yesterday and didn't come to class.", '他昨天生病了，沒來上課。'],
    status: 'weak', overdue: 77, interval: 15, hist: [3, 2, 33, 6.8],
  },
  {
    id: 142055, s: '学习', t: '學習', py: 'xué xí', tpy: 'xue xi', tones: '22',
    defs: ['to study', 'to learn'],
    sent: [588, '我每天学习汉语。', 'Wǒ měitiān xuéxí Hànyǔ.', 'I study Chinese every day.', '我每天學習漢語。'],
    status: 'weak', overdue: 71, interval: 28, hist: [3, 6, 64, 6.8],
  },
  {
    id: 139603, s: '太', py: 'tài', tpy: 'tai', tones: '4',
    defs: ['too', 'much too', 'extremely'],
    sent: [571, '这个西瓜太大了。', 'Zhège xīguā tài dà le.', 'This watermelon is too big.', '這個西瓜太大了。'],
    status: 'weak', overdue: 66, interval: 34, hist: [3, 4, 56, 21.4],
  },
  {
    id: 144929, s: '少', py: 'shǎo', tpy: 'shao', tones: '3',
    defs: ['few', 'little', 'less'],
    sent: [601, '今天来的人很少。', 'Jīntiān lái de rén hěn shǎo.', 'Very few people came today.', '今天來的人很少。'],
    status: 'weak', overdue: 60, interval: 30, hist: [6, 4, 42, 14.8],
  },
  {
    id: 200849, s: '号', t: '號', py: 'hào', tpy: 'hao', tones: '4',
    defs: ['number', 'day of the month', 'size'],
    sent: [838, '今天是十二月二十八号。', "Jīntiān shì shí'èr yuè èrshíbā hào.", 'Today is December 28th.', '今天是十二月二十八號。'],
    status: 'weak', overdue: 52, interval: 26, hist: [1, 6, 78, 18.1],
  },
  {
    id: 204913, s: '谁', t: '誰', py: 'shéi', tpy: 'shei', tones: '2',
    defs: ['who', 'whom'],
    sent: [856, '他是谁？', 'Tā shì shéi?', 'Who is he?', '他是誰？'],
    status: 'weak', overdue: 45, interval: 19, hist: [3, 4, 56, 12.3],
  },

  // --- session 2329812 cards (second HAR) ---
  {
    id: 184220, s: '真', py: 'zhēn', tpy: 'zhen', tones: '1',
    defs: ['really', 'truly', 'indeed', 'real', 'true', 'genuine'],
    sent: [730, '这些货品是真的还是假的？', 'Zhèxiē huòpǐn shì zhēn de háishi jiǎ de?', 'Are these products genuine or fake?', '這些貨品是真的還是假的？'],
    status: 'weak', overdue: 44, interval: 21, hist: [5, 1, 14, 2.4],
  },
  {
    id: 147380, s: '帮助', t: '幫助', py: 'bāng zhù', tpy: 'bang zhu', tones: '14',
    defs: ['to help', 'assistance'],
    sent: [612, '谢谢你帮助我。', 'Xièxie nǐ bāngzhù wǒ.', 'Thank you for helping me.', '謝謝你幫助我。'],
    status: 'weak', overdue: 42, interval: 17, hist: [5, 1, 14, 2.4],
  },
  {
    id: 179527, s: '玩', py: 'wán', tpy: 'wan', tones: '2',
    defs: ['to play', 'to have fun'],
    sent: [452, '孩子们在公园里玩。', 'Háizimen zài gōngyuán li wán.', 'The children are playing in the park.', '孩子們在公園裡玩。'],
    status: 'weak', overdue: 40, interval: 20, hist: [5, 1, 14, 1.9],
  },
  {
    id: 184421, s: '眼睛', py: 'yǎn jing', opy: 'yǎn jīng', tpy: 'yan jing', tones: '35', otones: '31',
    defs: ['eye'],
    sent: [733, '她的眼睛很漂亮。', 'Tā de yǎnjing hěn piàoliang.', 'Her eyes are very beautiful.', '她的眼睛很漂亮。'],
    status: 'weak', overdue: 38, interval: 14, hard: true, hist: [6, 0, 0, 0],
  },
  {
    id: 206955, s: '宾馆', t: '賓館', py: 'bīn guǎn', tpy: 'bin guan', tones: '13',
    defs: ['hotel', 'guesthouse'],
    sent: [868, '我们住在火车站附近的宾馆。', 'Wǒmen zhù zài huǒchēzhàn fùjìn de bīnguǎn.', 'We are staying at a hotel near the train station.', '我們住在火車站附近的賓館。'],
    status: 'weak', overdue: 36, interval: 25, hist: [4, 1, 20, 3.1],
  },
  {
    id: 122783, s: '先生', py: 'xiān sheng', opy: 'xiān shēng', tpy: 'xian sheng', tones: '15', otones: '11',
    defs: ['Mr.', 'sir', 'husband', 'teacher'],
    sent: [506, '王先生是我们的经理。', 'Wáng xiānsheng shì wǒmen de jīnglǐ.', 'Mr. Wang is our manager.', '王先生是我們的經理。'],
    status: 'weak', overdue: 34, interval: 38, hard: true, hist: [5, 8, 60, 56.1],
  },
  {
    id: 137984, s: '多', py: 'duō', tpy: 'duo', tones: '1',
    defs: ['many', 'much', 'more'],
    sent: [560, '这个班有多少学生？', 'Zhège bān yǒu duōshao xuésheng?', 'How many students are in this class?', '這個班有多少學生？'],
    status: 'weak', overdue: 32, interval: 41, hard: true, hist: [7, 4, 36, 55.2],
  },
  {
    id: 187702, s: '穿', py: 'chuān', tpy: 'chuan', tones: '1',
    defs: ['to wear', 'to put on'],
    sent: [748, '今天很冷，多穿点衣服。', 'Jīntiān hěn lěng, duō chuān diǎn yīfu.', "It's cold today; wear more clothes.", '今天很冷，多穿點衣服。'],
    status: 'weak', overdue: 30, interval: 9, hist: [2, 2, 40, 1.6],
  },
  {
    id: 136988, s: '报纸', t: '報紙', py: 'bào zhǐ', tpy: 'bao zhi', tones: '43',
    defs: ['newspaper'],
    sent: [550, '爸爸每天早上看报纸。', 'Bàba měitiān zǎoshang kàn bàozhǐ.', 'Dad reads the newspaper every morning.', '爸爸每天早上看報紙。'],
    status: 'weak', overdue: 28, interval: 12, hard: true, hist: [4, 2, 33, 1.6],
  },
  {
    id: 195126, s: '能', py: 'néng', tpy: 'neng', tones: '2',
    defs: ['can', 'be able to', 'be capable of'],
    sent: [801, '你能说中文吗？', 'Nǐ néng shuō Zhōngwén ma?', 'Can you speak Chinese?', '你能說中文嗎？'],
    status: 'weak', overdue: 26, interval: 31, hist: [5, 3, 38, 55.2],
  },

  // --- additional due words ---
  {
    id: 101101, s: '朋友', py: 'péng you', opy: 'péng yǒu', tpy: 'peng you', tones: '25', otones: '23',
    defs: ['friend'],
    sent: [210, '他是我最好的朋友。', 'Tā shì wǒ zuì hǎo de péngyou.', 'He is my best friend.', '他是我最好的朋友。'],
    status: 'weak', overdue: 24, interval: 27, hist: [2, 5, 71, 22.4],
  },
  {
    id: 102102, s: '喜欢', t: '喜歡', py: 'xǐ huan', opy: 'xǐ huān', tpy: 'xi huan', tones: '35', otones: '31',
    defs: ['to like', 'to be fond of'],
    sent: [220, '我喜欢喝中国茶。', 'Wǒ xǐhuan hē Zhōngguó chá.', 'I like drinking Chinese tea.', '我喜歡喝中國茶。'],
    status: 'weak', overdue: 22, interval: 23, hist: [3, 4, 57, 17.2],
  },
  {
    id: 103103, s: '老师', t: '老師', py: 'lǎo shī', tpy: 'lao shi', tones: '31',
    defs: ['teacher'],
    sent: [230, '我们的老师很耐心。', 'Wǒmen de lǎoshī hěn nàixīn.', 'Our teacher is very patient.', '我們的老師很耐心。'],
    status: 'weak', overdue: 20, interval: 18, hist: [2, 3, 60, 14.0],
  },
  {
    id: 104104, s: '学生', t: '學生', py: 'xué sheng', opy: 'xué shēng', tpy: 'xue sheng', tones: '25', otones: '21',
    defs: ['student', 'pupil'],
    sent: [240, '我们班有二十个学生。', 'Wǒmen bān yǒu èrshí gè xuésheng.', 'There are twenty students in our class.', '我們班有二十個學生。'],
    status: 'weak', overdue: 18, interval: 21, hist: [1, 4, 80, 19.5],
  },
  {
    id: 105105, s: '今天', py: 'jīn tiān', tpy: 'jin tian', tones: '11',
    defs: ['today'],
    sent: [250, '今天天气很好。', 'Jīntiān tiānqì hěn hǎo.', 'The weather is nice today.', '今天天氣很好。'],
    status: 'weak', overdue: 16, interval: 12, hist: [3, 3, 50, 9.2],
  },
  {
    id: 106106, s: '明天', py: 'míng tiān', tpy: 'ming tian', tones: '21',
    defs: ['tomorrow'],
    sent: [260, '明天见！', 'Míngtiān jiàn!', 'See you tomorrow!', '明天見！'],
    status: 'weak', overdue: 14, interval: 15, hist: [2, 2, 50, 8.1],
  },
  {
    id: 107107, s: '吃饭', t: '吃飯', py: 'chī fàn', tpy: 'chi fan', tones: '14',
    defs: ['to eat a meal', 'to have a meal'],
    sent: [270, '我们一起去吃饭吧。', 'Wǒmen yìqǐ qù chīfàn ba.', "Let's go eat together.", '我們一起去吃飯吧。'],
    status: 'weak', overdue: 12, interval: 19, hist: [2, 4, 67, 13.5],
  },
  {
    id: 108108, s: '电脑', t: '電腦', py: 'diàn nǎo', tpy: 'dian nao', tones: '43',
    defs: ['computer'],
    sent: [280, '我的电脑坏了。', 'Wǒ de diànnǎo huài le.', 'My computer is broken.', '我的電腦壞了。'],
    status: 'weak', overdue: 10, interval: 16, hist: [3, 2, 40, 10.4],
  },
  {
    id: 109109, s: '电话', t: '電話', py: 'diàn huà', tpy: 'dian hua', tones: '44',
    defs: ['telephone', 'phone call'],
    sent: [290, '请给我打电话。', 'Qǐng gěi wǒ dǎ diànhuà.', 'Please give me a call.', '請給我打電話。'],
    status: 'weak', overdue: 9, interval: 14, hist: [2, 3, 60, 8.8],
  },
  {
    id: 110110, s: '时间', t: '時間', py: 'shí jiān', tpy: 'shi jian', tones: '21',
    defs: ['time'],
    sent: [300, '你今天有时间吗？', 'Nǐ jīntiān yǒu shíjiān ma?', 'Do you have time today?', '你今天有時間嗎？'],
    status: 'weak', overdue: 8, interval: 22, hist: [1, 5, 83, 21.0],
  },
  {
    id: 111111, s: '医院', t: '醫院', py: 'yī yuàn', tpy: 'yi yuan', tones: '14',
    defs: ['hospital'],
    sent: [310, '他去医院看朋友。', 'Tā qù yīyuàn kàn péngyou.', 'He went to the hospital to visit a friend.', '他去醫院看朋友。'],
    status: 'weak', overdue: 7, interval: 17, hist: [2, 3, 60, 12.1],
  },
  {
    id: 112112, s: '火车', t: '火車', py: 'huǒ chē', tpy: 'huo che', tones: '31',
    defs: ['train'],
    sent: [320, '火车快到了。', 'Huǒchē kuài dào le.', 'The train is arriving soon.', '火車快到了。'],
    status: 'weak', overdue: 6, interval: 13, hist: [1, 4, 80, 11.0],
  },
  {
    id: 113113, s: '飞机', t: '飛機', py: 'fēi jī', tpy: 'fei ji', tones: '11',
    defs: ['airplane', 'plane'],
    sent: [330, '我坐飞机去北京。', 'Wǒ zuò fēijī qù Běijīng.', "I'm going to Beijing by plane.", '我坐飛機去北京。'],
    status: 'weak', overdue: 5, interval: 11, hist: [2, 2, 50, 7.6],
  },
  {
    id: 114114, s: '天气', t: '天氣', py: 'tiān qì', tpy: 'tian qi', tones: '14',
    defs: ['weather'],
    sent: [340, '明天的天气怎么样？', 'Míngtiān de tiānqì zěnmeyàng?', 'What will the weather be like tomorrow?', '明天的天氣怎麼樣？'],
    status: 'weak', overdue: 3, interval: 9, hist: [3, 2, 40, 5.5],
  },

  // --- strong words (scheduled in the future) ---
  {
    id: 201201, s: '中国', t: '中國', py: 'Zhōng guó', tpy: 'Zhong guo', tones: '12',
    defs: ['China'],
    sent: [410, '我想去中国旅行。', 'Wǒ xiǎng qù Zhōngguó lǚxíng.', 'I want to travel to China.', '我想去中國旅行。'],
    status: 'strong', interval: 62, since: 8, hist: [1, 6, 86, 110.4],
  },
  {
    id: 202202, s: '谢谢', t: '謝謝', py: 'xiè xie', opy: 'xiè xiè', tpy: 'xie xie', tones: '45', otones: '44',
    defs: ['to thank', 'thanks'],
    sent: [420, '谢谢你的帮助。', 'Xièxie nǐ de bāngzhù.', 'Thank you for your help.', '謝謝你的幫助。'],
    status: 'strong', interval: 48, since: 4, hist: [0, 5, 100, 47.2],
  },
  {
    id: 203203, s: '书', t: '書', py: 'shū', tpy: 'shu', tones: '1',
    defs: ['book'],
    sent: [430, '我在看一本书。', 'Wǒ zài kàn yì běn shū.', 'I am reading a book.', '我在看一本書。'],
    status: 'strong', interval: 30, since: 6, hist: [1, 3, 75, 39.0],
  },
  {
    id: 204204, s: '水', py: 'shuǐ', tpy: 'shui', tones: '3',
    defs: ['water'],
    sent: [440, '请给我一杯水。', 'Qǐng gěi wǒ yì bēi shuǐ.', 'Please give me a glass of water.', '請給我一杯水。'],
    status: 'strong', interval: 21, since: 2, hist: [0, 4, 100, 28.5],
  },
  {
    id: 205205, s: '人', py: 'rén', tpy: 'ren', tones: '2',
    defs: ['person', 'people'],
    sent: [450, '那里有很多人。', 'Nàlǐ yǒu hěn duō rén.', 'There are many people there.', '那裡有很多人。'],
    status: 'strong', interval: 90, since: 12, hist: [0, 8, 100, 78.0],
  },
  {
    id: 206206, s: '好', py: 'hǎo', tpy: 'hao', tones: '3',
    defs: ['good', 'well', 'fine'],
    sent: [460, '这个问题很好。', 'Zhège wèntí hěn hǎo.', 'This question is very good.', '這個問題很好。'],
    status: 'strong', interval: 75, since: 9, hist: [1, 7, 88, 70.2],
  },
  {
    id: 207207, s: '是', py: 'shì', tpy: 'shi', tones: '4',
    defs: ['to be', 'yes'],
    sent: [470, '他是我的同学。', 'Tā shì wǒ de tóngxué.', 'He is my classmate.', '他是我的同學。'],
    status: 'strong', interval: 40, since: 5, hist: [0, 6, 100, 51.6],
  },
  {
    id: 208208, s: '有', py: 'yǒu', tpy: 'you', tones: '3',
    defs: ['to have', 'there is'],
    sent: [480, '我有一个问题。', 'Wǒ yǒu yí gè wèntí.', 'I have a question.', '我有一個問題。'],
    status: 'strong', interval: 33, since: 3, hist: [1, 5, 83, 44.3],
  },
  {
    id: 114842, s: '下午', py: 'xià wǔ', tpy: 'xia wu', tones: '43',
    defs: ['afternoon'],
    sent: [250, '今天下午我要去图书馆。', 'Jīntiān xiàwǔ wǒ yào qù túshūguǎn.', "I'm going to the library this afternoon.", '今天下午我要去圖書館。'],
    status: 'strong', interval: 52.69, since: 2, hist: [4, 11, 73, 28.8],
  },
  {
    id: 138319, s: '大', py: 'dà', tpy: 'da', tones: '4',
    defs: ['big', 'large'],
    sent: [566, '这个城市很大。', 'Zhège chéngshì hěn dà.', 'This city is very big.', '這個城市很大。'],
    status: 'strong', interval: 20.6, since: 3, hist: [3, 2, 40, 11.06],
  },
  {
    id: 209209, s: '工作', py: 'gōng zuò', tpy: 'gong zuo', tones: '14',
    defs: ['work', 'job', 'to work'],
    sent: [490, '他在一家银行工作。', 'Tā zài yì jiā yínháng gōngzuò.', 'He works at a bank.', '他在一家銀行工作。'],
    status: 'strong', interval: 66, since: 7, hist: [1, 5, 83, 61.7],
  },
  {
    id: 210210, s: '漂亮', py: 'piào liang', opy: 'piào liàng', tpy: 'piao liang', tones: '45', otones: '44',
    defs: ['beautiful', 'pretty'],
    sent: [500, '这座公园很漂亮。', 'Zhè zuò gōngyuán hěn piàoliang.', 'This park is very beautiful.', '這座公園很漂亮。'],
    status: 'strong', interval: 44, since: 5, hist: [1, 4, 80, 41.2],
  },
  {
    id: 211211, s: '高兴', t: '高興', py: 'gāo xìng', tpy: 'gao xing', tones: '14',
    defs: ['happy', 'glad'],
    sent: [510, '见到你我很高兴。', 'Jiàndào nǐ wǒ hěn gāoxìng.', "I'm very glad to see you.", '見到你我很高興。'],
    status: 'strong', interval: 58, since: 6, hist: [0, 5, 100, 54.0],
  },
  {
    id: 212212, s: '城市', py: 'chéng shì', tpy: 'cheng shi', tones: '24',
    defs: ['city'],
    sent: [520, '上海是中国最大的城市。', 'Shànghǎi shì Zhōngguó zuì dà de chéngshì.', 'Shanghai is the largest city in China.', '上海是中國最大的城市。'],
    status: 'strong', interval: 85, since: 9, hist: [1, 4, 80, 79.1],
  },

  // --- 都 (observed word page 212376, kept as a strong word in this demo) ---
  {
    id: 212376, s: '都', py: 'dōu', tpy: 'dou', tones: '1',
    defs: ['all', 'both', 'entirely', '(used for emphasis) even', 'already', '(not) at all'],
    sent: [230, '每个人都有自己的梦想。', 'Měi gè rén dōu yǒu zìjǐ de mèngxiǎng.', 'Everyone has their own dreams.', '每個人都有自己的夢想。'],
    status: 'strong', interval: 120.83, since: 4, hist: [6, 5, 45, 61.85],
  },
];

// Related words shown on word-detail pages (compounds / components), based on DATA_MODELS §2.5.
const RELATIONS = {
  212376: {
    compounds: [
      { id: 221858, simplified: '首都', traditional: '首都', opinyin: 'shǒu dū', definitions: [{ text: 'capital (city)', kind: 'common' }], status: 'strong' },
      { id: 221902, simplified: '都市', traditional: '都市', opinyin: 'dū shì', definitions: [{ text: 'city; metropolis', kind: 'common' }], status: 'unstudied' },
    ],
    components: [],
  },
  142055: {
    compounds: [{ id: 142101, simplified: '学期', traditional: '學期', opinyin: 'xué qī', definitions: [{ text: 'school term; semester', kind: 'common' }], status: 'unstudied' }],
    components: [
      { id: 142001, simplified: '学', traditional: '學', opinyin: 'xué', definitions: [{ text: 'to learn; to study', kind: 'common' }], status: 'strong' },
      { id: 142002, simplified: '习', traditional: '習', opinyin: 'xí', definitions: [{ text: 'to practice; habit', kind: 'common' }], status: 'strong' },
    ],
  },
  201201: {
    compounds: [{ id: 201301, simplified: '中国人', traditional: '中國人', opinyin: 'Zhōngguó rén', definitions: [{ text: 'Chinese person', kind: 'common' }], status: 'strong' }],
    components: [
      { id: 201001, simplified: '中', opinyin: 'zhōng', definitions: [{ text: 'middle; center', kind: 'common' }], status: 'strong' },
      { id: 201002, simplified: '国', traditional: '國', opinyin: 'guó', definitions: [{ text: 'country; nation', kind: 'common' }], status: 'strong' },
    ],
  },
  108108: {
    compounds: [],
    components: [
      { id: 108001, simplified: '电', traditional: '電', opinyin: 'diàn', definitions: [{ text: 'electricity', kind: 'common' }], status: 'strong' },
      { id: 108002, simplified: '脑', traditional: '腦', opinyin: 'nǎo', definitions: [{ text: 'brain', kind: 'common' }], status: 'unstudied' },
    ],
  },
  133326: {
    compounds: [],
    components: [
      { id: 133001, simplified: '唱', opinyin: 'chàng', definitions: [{ text: 'to sing', kind: 'common' }], status: 'strong' },
      { id: 133002, simplified: '歌', opinyin: 'gē', definitions: [{ text: 'song', kind: 'common' }], status: 'strong' },
    ],
  },
  112112: {
    compounds: [{ id: 112301, simplified: '火车站', traditional: '火車站', opinyin: 'huǒchēzhàn', definitions: [{ text: 'train station', kind: 'common' }], status: 'unstudied' }],
    components: [
      { id: 112001, simplified: '火', opinyin: 'huǒ', definitions: [{ text: 'fire', kind: 'common' }], status: 'strong' },
      { id: 112002, simplified: '车', traditional: '車', opinyin: 'chē', definitions: [{ text: 'vehicle; car', kind: 'common' }], status: 'strong' },
    ],
  },
  113113: {
    compounds: [],
    components: [
      { id: 113001, simplified: '飞', traditional: '飛', opinyin: 'fēi', definitions: [{ text: 'to fly', kind: 'common' }], status: 'strong' },
      { id: 113002, simplified: '机', traditional: '機', opinyin: 'jī', definitions: [{ text: 'machine; aircraft', kind: 'common' }], status: 'strong' },
    ],
  },
};

// Unstudied words that appear only inside the demo "HSK 2.0 Level 2" list (ListView items).
const EXTRA_LIST_WORDS = [
  [301301, '苹果', '蘋果', 'píng guǒ', 'ping guo', 'apple'],
  [301302, '香蕉', '香蕉', 'xiāng jiāo', 'xiang jiao', 'banana'],
  [301303, '猫', '貓', 'māo', 'mao', 'cat'],
  [301304, '狗', '狗', 'gǒu', 'gou', 'dog'],
  [301305, '米饭', '米飯', 'mǐ fàn', 'mi fan', 'cooked rice'],
  [301306, '面条', '麵條', 'miàn tiáo', 'mian tiao', 'noodles'],
  [301307, '鸡蛋', '雞蛋', 'jī dàn', 'ji dan', 'egg'],
  [301308, '牛奶', '牛奶', 'niú nǎi', 'niu nai', 'milk'],
  [301309, '咖啡', '咖啡', 'kā fēi', 'ka fei', 'coffee'],
  [301310, '茶', '茶', 'chá', 'cha', 'tea'],
  [301311, '果汁', '果汁', 'guǒ zhī', 'guo zhi', 'fruit juice'],
  [301312, '学校', '學校', 'xué xiào', 'xue xiao', 'school'],
  [301313, '教室', '教室', 'jiào shì', 'jiao shi', 'classroom'],
  [301314, '图书馆', '圖書館', 'tú shū guǎn', 'tu shu guan', 'library'],
  [301315, '商店', '商店', 'shāng diàn', 'shang dian', 'shop'],
  [301316, '公园', '公園', 'gōng yuán', 'gong yuan', 'park'],
  [301317, '车站', '車站', 'chē zhàn', 'che zhan', 'station'],
  [301318, '机场', '機場', 'jī chǎng', 'ji chang', 'airport'],
  [301319, '银行', '銀行', 'yín háng', 'yin hang', 'bank'],
  [301320, '邮局', '郵局', 'yóu jú', 'you ju', 'post office'],
  [301321, '饭店', '飯店', 'fàn diàn', 'fan dian', 'restaurant; hotel'],
  [301322, '杯子', '杯子', 'bēi zi', 'bei zi', 'cup; glass'],
  [301323, '桌子', '桌子', 'zhuō zi', 'zhuo zi', 'table; desk'],
  [301324, '椅子', '椅子', 'yǐ zi', 'yi zi', 'chair'],
  [301325, '衣服', '衣服', 'yī fu', 'yi fu', 'clothes'],
  [301326, '鞋子', '鞋子', 'xié zi', 'xie zi', 'shoes'],
  [301327, '帽子', '帽子', 'mào zi', 'mao zi', 'hat; cap'],
  [301328, '手表', '手錶', 'shǒu biǎo', 'shou biao', 'wristwatch'],
  [301329, '手机', '手機', 'shǒu jī', 'shou ji', 'mobile phone'],
  [301330, '自行车', '自行車', 'zì xíng chē', 'zi xing che', 'bicycle'],
];

/* ------------------------------------------------------------------ */
/* Catalogue (read-only metadata, modelled on TopNav props from /lists) */
/* ------------------------------------------------------------------ */

const CATALOGUE = {
  exams: [
    { id: 2, name: 'HSK 2.0 (2011)', desc: 'Classic HSK vocabulary by level. Demo includes Level 2.', ref: 'exam:2:3', preview: 'HSK 2.0 · Level 2' },
    { id: 3, name: 'HSK 3.0 (2021)', desc: 'Three-band HSK 3.0 vocabulary. Sample entry only in demo.' },
    { id: 4, name: 'TOCFL', desc: 'Test of Chinese as a Foreign Language vocabulary.' },
    { id: 5, name: 'New Practical Chinese Reader', desc: 'Vocabulary aligned to the NPCR textbook series.' },
  ],
  textbooks: [
    { id: 1, title: 'HSK Standard Course', desc: 'Vocabulary by HSK Standard Course lesson.' },
    { id: 2, title: 'New Practical Chinese Reader', desc: 'Reader vocabulary and example sentences.' },
    { id: 3, title: 'Integrated Chinese', desc: 'Integrated Chinese series vocabulary.' },
    { id: 4, title: 'Boyaa Chinese', desc: 'Boyaa textbook vocabulary.' },
    { id: 5, title: 'Discovering Chinese', desc: 'Secondary-school Chinese series.' },
  ],
  topics: [
    { id: 1, name: 'Food & Drink', desc: 'Ordering, cooking and eating out.' },
    { id: 2, name: 'Travel', desc: 'Transport, hotels and directions.' },
    { id: 3, name: 'Business Chinese', desc: 'Workplace and meeting vocabulary.' },
    { id: 4, name: 'Daily Life', desc: 'Everyday routines and errands.' },
    { id: 5, name: 'Health', desc: 'Body, symptoms and seeing a doctor.' },
    { id: 6, name: 'Technology', desc: 'Devices, internet and apps.' },
  ],
  frequencyLists: [
    { id: 1, name: 'Top 500 spoken words', desc: 'Most frequent words in spoken Chinese (metadata only in demo).' },
    { id: 2, name: 'Top 1000 written words', desc: 'Most frequent words in news and books.' },
    { id: 3, name: 'HSK 2.0 frequency order', desc: 'HSK vocabulary sorted by corpus frequency.' },
  ],
  communityLists: [
    { id: 9001, name: 'HSK 2.0 Level 2 — community edition', desc: 'Shared list notes (metadata only in demo).' },
    { id: 9002, name: 'Everyday conversational phrases', desc: 'Community-shared list.' },
    { id: 9003, name: 'Business meeting vocabulary', desc: 'Community-shared list.' },
  ],
  popularLists: [
    { name: 'Top 500 spoken words', path: '/lists/top-500-spoken' },
    { name: 'HSK 2.0 Level 2', path: '/exams/HSK%202.0%20(2011)/exam_levels/3' },
  ],
  thirdParties: [
    { id: 1, name: 'Duolingo', desc: 'Sync with Duolingo.', url: '#' },
    { id: 2, name: 'HelloChinese', desc: 'Import words from HelloChinese.', url: '#' },
  ],
  schools: [{ id: 1, name: 'Demo Language School', desc: 'School classroom lists (metadata only).' }],
  gradedReaders: [{ id: 1, title: 'Mandarin Companion — Level 1', desc: 'Graded reader vocabulary (metadata only).' }],
  communities: [{ id: 1, name: 'Hack Chinese Community', desc: 'Discussion and shared lists.' }],
  podcasts: [{ id: 1, name: 'ChinesePod', desc: 'Podcast learning resources (metadata only).' }],
  privateLists: [],
  sharedLists: [],
  syncLists: [],
};

const PREFS = {
  dashboardVocabSizeStat: 'recallable',
  dashboardCharsStat: 'studied',
  dashboardReviewsStat: 'current_month',
  dashboardVelocityStat: 'days_7',
  dashboardRetentionStat: 'lifetime',
  darkMode: true,
  preferredStudyLimit: 'words',
  preferredStudyWords: 10,
  desiredStudyDuration: 10,
  trainProduction: true,
  reviewMode: '4-click',
  highlightHardWords: true,
  study2Eligible: false,
};

/* ------------------------------------------------------------------ */
/* Seed builder                                                        */
/* ------------------------------------------------------------------ */

function fullSentence(sent) {
  return {
    id: sent[0],
    simplified: sent[1],
    traditional: sent[4] || sent[1],
    pinyin: sent[2],
    english: sent[3],
    word_id: 0,
    tags: null,
    hsk2_level: 2,
    hsk3_level: 2,
  };
}

export function buildSeed(now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  const words = {};
  const attempts = {};

  VOCAB.forEach((v, index) => {
    const rand = seededRandom(v.id);
    const weak = v.status === 'weak';
    const overdue = weak ? v.overdue : 0;
    const interval = weak
      ? (v.interval != null ? v.interval : 10 + Math.floor(rand() * 25))
      : v.interval;
    const since = weak ? Math.round(overdue + interval) : (v.since ?? 3);
    const lastReviewed = addDays(today, -since);
    const reviewDue = addDays(today, weak ? -overdue : Math.round(interval - since));
    const lapses = v.hist?.[0] ?? 2;
    const successes = v.hist?.[1] ?? 3;
    const learnedDaysAgo = 120 + index * 4 + Math.floor(rand() * 20);

    const sentence = fullSentence(v.sent);
    sentence.word_id = v.id;

    const word = {
      wordId: v.id,
      userWordId: 14780000 + index * 37,
      simplified: v.s,
      traditional: v.t || v.s,
      epinyin: v.py,
      opinyin: v.opy || v.py,
      tpinyin: v.tpy,
      spinyin: v.tpy.replace(/\s+/g, ''),
      epinyinTones: v.tones,
      opinyinTones: v.otones || v.tones,
      definitions: v.defs.map((text, i) => ({ text, kind: 'common', primary: i === 0 })),
      properNouns: [],
      surname: null,
      sentence,
      compounds: (RELATIONS[v.id]?.compounds || []),
      components: (RELATIONS[v.id]?.components || []),
      status: v.status,
      baseStatus: v.status,
      interval: round(interval, 4),
      strength: weak ? -Math.round(rand() * 2300) / 10 : round(93 + rand() * 7, 3),
      daysSinceLastReview: Math.max(0, Math.round((today - lastReviewed) / 86400000)),
      daysOverdue: weak ? overdue : 0,
      lifetimeFailTotal: lapses,
      lifetimeSuccessTotal: successes,
      isHard: Boolean(v.hard),
      longestPeriodRemembered: round(v.hist?.[3] ?? 6, 3),
      retentionRate: v.hist?.[2] ?? 50,
      snoozed: false,
      snoozeExpiresIn: null,
      masteryOverride: false,
      dateLearned: addDays(today, -learnedDaysAgo).toISOString(),
      isFormerLeech: lapses >= 6,
      lastReviewedAt: lastReviewed.toISOString(),
      reviewDueAt: reviewDue.toISOString(),
      failStreak: 0,
      blocked: false,
      assumedKnown: false,
      memorized: false,
      createdAt: addDays(today, -learnedDaysAgo - 3).toISOString(),
      updatedAt: lastReviewed.toISOString(),
      inHsk2: true,
    };
    words[word.wordId] = word;
    attempts[word.wordId] = seedAttemptsFor(word, today, rand);
  });

  const consistency = buildConsistency(today);
  const monthCounts = [96, 112, 134, 87, 121, 145, 158, 132, 140, 119, 128, 64];
  const attemptTotal = monthCounts.reduce((a, b) => a + b, 0);

  return {
    version: 1,
    createdAt: now.toISOString(),
    words,
    attempts,
    privateLists: [],
    preferences: { ...PREFS },
    sessions: { everyday: 72, weak: 2, assumed: 0, unstudied: 0, strong: 0, hard: 0, cram: 0, total: 74 },
    attemptsStats: { attempts: monthCounts.map((count, i) => ({ month_abbr: MONTH_ABBR[i], count })), one_year_max: 158, lifetime: attemptTotal },
    velocity: { lifetime: 0.463, days_7: 1.42, days_30: 1.1, days_90: 0.81, days_180: 0.528, days_365: 0.41, max: 1.9 },
    retention: { days_7: 0.86, days_30: 0.81, days_90: 0.77, days_180: 0.72, days_365: 0.694, lifetime: 0.71 },
    consistency,
    sessionCounter: 2329930,
    activeSession: null,
    completedSessions: [],
  };
}

const MONTH_ABBR = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function seedAttemptsFor(word, today, rand) {
  // Newest-first synthetic attempt history consistent with the word's current state.
  const list = [];
  const baseInterval = [0, 1, 3, 5, 10, 12, 21, 52, 120];
  const count = 4 + Math.floor(rand() * 4);
  const lastIsFail = word.status === 'weak';
  let t = new Date(word.lastReviewedAt);
  // Most recent attempt (the one that set the current schedule).
  list.push({
    id: 81000000 + word.wordId * 10 + 1,
    studySessionId: 2273000 + Math.floor(rand() * 5000),
    wordId: word.wordId,
    result: lastIsFail ? 'fail' : 'pass',
    attemptDate: t.toISOString(),
    lastReviewedDate: addDays(t, -Math.max(1, Math.round(word.interval))).toISOString(),
    interval: lastIsFail ? 0 : Math.max(1, Math.round(word.interval)),
    new: false,
    assumedKnown: false,
  });
  for (let i = 1; i < count; i++) {
    t = addDays(t, -(9 + i * 13 + Math.floor(rand() * 9)));
    const failChance = lastIsFail ? 0.45 : 0.2;
    const fail = rand() < failChance && i > 1;
    const interval = fail ? 0 : baseInterval[Math.min(baseInterval.length - 1, Math.max(1, Math.floor(rand() * (baseInterval.length - 1))))];
    list.push({
      id: 81000000 + word.wordId * 10 + 1 + i,
      studySessionId: 2273000 + Math.floor(rand() * 5000),
      wordId: word.wordId,
      result: fail ? 'fail' : 'pass',
      attemptDate: t.toISOString(),
      lastReviewedDate: addDays(t, -(5 + Math.floor(rand() * 20))).toISOString(),
      interval,
      new: false,
      assumedKnown: false,
    });
  }
  return list;
}

function buildConsistency(today) {
  const out = {};
  const thisYear = today.getFullYear();
  for (let year = thisYear - 1; year <= thisYear; year++) {
    out[String(year)] = {};
    for (let month = 1; month <= 12; month++) {
      const daysInMonth = new Date(year, month, 0).getDate();
      const days = {};
      let active = 0;
      for (let day = 1; day <= daysInMonth; day++) {
        const date = new Date(year, month - 1, day, 12, 0, 0, 0);
        let seconds = 0;
        if (date <= today && !(year === thisYear - 1 && month < 9)) {
          const r = seededRandom(year * 10000 + month * 100 + day)();
          const ageDays = Math.floor((today - date) / 86400000);
          if (ageDays <= 6) seconds = 540 + Math.floor(r * 900); // guarantees a current streak
          else if (r < 0.2) seconds = 0;
          else seconds = 300 + Math.floor(r * r * 2300);
        } else if (date <= today) {
          const r = seededRandom(year * 10000 + month * 100 + day)();
          seconds = r < 0.35 ? 0 : 180 + Math.floor(r * r * 1700);
        }
        days[String(day)] = seconds;
        if (seconds > 300) active++;
      }
      out[String(year)][String(month)] = { days_with_elapsed_time_over_300: active, days };
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Derived helpers used by the demo adapter                            */
/* ------------------------------------------------------------------ */

export function buildCounts(words, extras = EXTRA_LIST_WORDS) {
  const list = Object.values(words);
  const studied = list.filter((w) => w.status !== 'unstudied');
  const weak = studied.filter((w) => w.status === 'weak').length;
  const strong = studied.filter((w) => w.status === 'strong').length;
  const hard = studied.filter((w) => w.status === 'weak' && w.isHard).length;
  const charsStudied = new Set();
  const charsSeen = new Set();
  for (const w of studied) {
    for (const ch of w.simplified) if (/[\u3400-\u9fff]/.test(ch)) charsStudied.add(ch);
    for (const ch of `${w.simplified}${w.sentence?.simplified || ''}`) if (/[\u3400-\u9fff]/.test(ch)) charsSeen.add(ch);
  }
  for (const e of extras) {
    for (const ch of e[1]) if (/[\u3400-\u9fff]/.test(ch)) charsSeen.add(ch);
  }
  return {
    blocked: 0, memorized: 0, assumed: 0, not_assumed: studied.length, mastered: 0,
    weak, strong, snoozed: 0, hard, suspended: 0,
    known_all_types: studied.length, recallable: strong, strong_all_types: strong,
    due_now: weak, studied: studied.length,
    chars_studied: String(charsStudied.size), chars_seen: String(charsSeen.size),
  };
}

export function extraListEntries() {
  return EXTRA_LIST_WORDS.map(([id, s, t, opinyin, spinyin, def]) => ({
    wordId: id, simplified: s, traditional: t, opinyin, spinyin,
    definitions: [{ text: def, kind: 'common' }],
    interval: null, strength: null, daysSinceLastReview: null,
    status: 'unstudied', baseStatus: 'unstudied',
    dateAddedToList: '2026-07-10T06:08:39.230Z',
    isHard: false, masteryOverride: false, snoozed: false, snoozeExpiresIn: null,
    inHsk2: true,
  }));
}

export { VOCAB, RELATIONS, CATALOGUE, PREFS, MONTH_ABBR };
