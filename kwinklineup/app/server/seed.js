'use strict';
/**
 * seed.js —— 示例元数据（只在数据库首次创建时写入）
 *
 * 全是「元数据」：标题、类型、年份、导演/演员、简介、封面链接、资料链接、标签。
 * 不含、也不会产生任何 mp4/mp3 等真实媒体文件。
 * 封面/资料链接仅为 URL 字符串，服务端从不请求它们。
 * 时间使用固定值，保证测试可复现。
 */

const T = {
  f: '2026-10-01T09:00:00.000Z',
  l1: '2026-10-02T10:12:00.000Z',
  l2: '2026-10-03T20:30:00.000Z',
  l3: '2026-10-05T11:05:00.000Z',
  i: '2026-10-06T12:00:00.000Z',
  r1: '2026-10-07T21:15:00.000Z',
  r2: '2026-10-08T22:40:00.000Z',
  r3: '2026-10-09T19:05:00.000Z',
  r4: '2026-10-10T20:00:00.000Z',
  r5: '2026-10-11T20:30:00.000Z',
  r6: '2026-10-12T20:10:00.000Z'
};

/** 用片名构造「一定可用」的资料检索链接，避免捏造具体 IMDb/TMDB 条目 ID */
function refs(title, original) {
  return [
    { label: 'TMDB 资料检索', url: 'https://www.themoviedb.org/search?query=' + encodeURIComponent(original || title) },
    { label: 'IMDb 资料检索', url: 'https://www.imdb.com/find?q=' + encodeURIComponent(original || title) }
  ];
}

function cover(slug, color) {
  return `https://placehold.co/300x450/${color}/f8fafc?text=${slug}`;
}

const RAW_ITEMS = [
  {
    id: 'itm-interstellar', list: 'lst-weekend', by: 'mem-parent', at: T.i,
    title: '星际穿越', original_title: 'Interstellar', type: 'movie', year: 2014,
    director: '克里斯托弗·诺兰',
    cast: ['马修·麦康纳', '安妮·海瑟薇', '杰西卡·查斯坦', '迈克尔·凯恩'],
    synopsis: '地球面临粮食危机，前宇航员库珀穿越虫洞，为人类寻找新的宜居星球，同时面对与女儿之间被相对论拉长的时间。',
    region: '美国', tags: ['科幻', '烧脑', '适合全家', '诺兰'], cover: cover('Interstellar', '1e3a5f')
  },
  {
    id: 'itm-spirited-away', list: 'lst-weekend', by: 'mem-parent', at: T.i,
    title: '千与千寻', original_title: '千と千尋の神隠し', type: 'animation', year: 2001,
    director: '宫崎骏', cast: ['柊瑠美', '入野自由', '夏木真理'],
    synopsis: '少女千寻误入神灵世界，父母被变成猪，她必须在汤屋工作并找回自己的名字，才能救回家人。',
    region: '日本', tags: ['动画', '治愈', '适合全家', '吉卜力'], cover: cover('SpiritedAway', '166534')
  },
  {
    id: 'itm-planet-earth', list: 'lst-nature', by: 'mem-kid', at: T.i,
    title: '地球脉动', original_title: 'Planet Earth', type: 'documentary', year: 2006,
    director: 'BBC 自然历史部',
    cast: ['大卫·爱登堡（解说）'],
    synopsis: '历时数年拍摄的自然纪录片，从极地到雨林、从深海到高山，记录地球上不同生境中的野生动物。',
    region: '英国', tags: ['自然', '纪录片', '适合全家', '摄影'], cover: cover('PlanetEarth', '14532d')
  },
  {
    id: 'itm-black-mirror', list: 'lst-night', by: 'mem-mother', at: T.i,
    title: '黑镜', original_title: 'Black Mirror', type: 'series', year: 2011,
    director: '查理·布鲁克（主创）', cast: ['单元剧，每集不同演员'],
    synopsis: '每集独立的科幻单元剧，以近未来的技术设定放大当代社会的焦虑与人性困境。',
    region: '英国', tags: ['科幻', '剧集', '成人向'], cover: cover('BlackMirror', '111827')
  },
  {
    id: 'itm-parasite', list: 'lst-night', by: 'mem-mother', at: T.i,
    title: '寄生虫', original_title: '기생충', type: 'movie', year: 2019,
    director: '奉俊昊', cast: ['宋康昊', '李善均', '曹如晶', '崔宇植'],
    synopsis: '住在半地下室的金家四口陆续进入富有的朴家工作，两个家庭之间的界限逐渐崩塌。',
    region: '韩国', tags: ['剧情', '悬疑', '高分', '成人向'], cover: cover('Parasite', '7f1d1d')
  },
  {
    id: 'itm-ming1566', list: 'lst-night', by: 'mem-mother', at: T.i,
    title: '大明王朝1566', original_title: '大明王朝1566', type: 'series', year: 2007,
    director: '张黎', cast: ['陈宝国', '黄志忠', '倪大红', '王庆祥'],
    synopsis: '以嘉靖年间「改稻为桑」为线索，展开朝堂、地方与民生之间的权力博弈。',
    region: '中国', tags: ['历史', '剧集', '高分'], cover: cover('Ming1566', '78350f')
  },
  {
    id: 'itm-your-name', list: 'lst-weekend', by: 'mem-kid', at: T.i,
    title: '你的名字。', original_title: '君の名は。', type: 'animation', year: 2016,
    director: '新海诚', cast: ['神木隆之介', '上白石萌音'],
    synopsis: '东京少年与深山少女在梦中互换身体，隔着时间与距离寻找彼此。',
    region: '日本', tags: ['动画', '青春', '爱情'], cover: cover('YourName', '1d4ed8')
  },
  {
    id: 'itm-free-solo', list: 'lst-nature', by: 'mem-kid', at: T.i,
    title: '徒手攀岩', original_title: 'Free Solo', type: 'documentary', year: 2018,
    director: '金国威 / 伊丽莎白·柴·瓦沙尔海伊', cast: ['亚历克斯·霍诺德'],
    synopsis: '记录攀岩者亚历克斯·霍诺德不使用绳索、独自完成酋长岩自由攀登的全过程。',
    region: '美国', tags: ['纪录片', '运动', '震撼'], cover: cover('FreeSolo', '9a3412')
  },
  {
    id: 'itm-inception', list: 'lst-weekend', by: 'mem-parent', at: T.i,
    title: '盗梦空间', original_title: 'Inception', type: 'movie', year: 2010,
    director: '克里斯托弗·诺兰',
    cast: ['莱昂纳多·迪卡普里奥', '约瑟夫·高登-莱维特', '艾伦·佩吉', '汤姆·哈迪'],
    synopsis: '盗梦团队通过共享梦境进入目标潜意识，任务不是窃取想法，而是植入一个念头。',
    region: '美国', tags: ['科幻', '烧脑', '诺兰'], cover: cover('Inception', '312e81')
  },
  {
    id: 'itm-friends', list: 'lst-weekend', by: 'mem-kid', at: T.i,
    title: '老友记', original_title: 'Friends', type: 'series', year: 1994,
    director: '大卫·克莱恩 / 玛塔·考夫曼（主创）',
    cast: ['詹妮弗·安妮斯顿', '柯特妮·考克斯', '马特·勒布朗', '马修·派瑞'],
    synopsis: '纽约曼哈顿六位好友在咖啡馆与公寓之间度过的十年日常。',
    region: '美国', tags: ['喜剧', '剧集', '下饭', '适合全家'], cover: cover('Friends', 'b45309')
  }
];

function createSeed(hashPassword) {
  const demoPassword = hashPassword('lineup1234');
  const members = [
    { id: 'mem-parent', family_id: 'fam-kwink', username: 'parent', display_name: '爸爸', password_hash: demoPassword, role: 'admin', trim_uid: null, disabled: false, created_at: T.f },
    { id: 'mem-mother', family_id: 'fam-kwink', username: 'mother', display_name: '妈妈', password_hash: demoPassword, role: 'member', trim_uid: null, disabled: false, created_at: T.f },
    { id: 'mem-kid', family_id: 'fam-kwink', username: 'kid', display_name: '小朋友', password_hash: demoPassword, role: 'member', trim_uid: null, disabled: false, created_at: T.f },
    { id: 'mem-guest', family_id: 'fam-kwink', username: 'guest', display_name: '访客', password_hash: demoPassword, role: 'member', trim_uid: null, disabled: false, created_at: T.f }
  ];

  const lists = [
    { id: 'lst-weekend', family_id: 'fam-kwink', owner_id: 'mem-parent', title: '周末家庭放映', description: '适合全家一起看的片子，谁都可以往里加', visibility: 'shared', created_at: T.l1, updated_at: T.l1 },
    { id: 'lst-night', family_id: 'fam-kwink', owner_id: 'mem-mother', title: '爸妈的深夜片单', description: '孩子睡着以后看的，仅自己可见', visibility: 'private', created_at: T.l2, updated_at: T.l2 },
    { id: 'lst-nature', family_id: 'fam-kwink', owner_id: 'mem-kid', title: '自然与纪实', description: '纪录片合集', visibility: 'shared', created_at: T.l3, updated_at: T.l3 }
  ];

  const collaborators = [
    { list_id: 'lst-weekend', member_id: 'mem-kid', role: 'editor', created_at: T.l1 },
    { list_id: 'lst-weekend', member_id: 'mem-guest', role: 'viewer', created_at: T.l1 }
  ];

  const items = RAW_ITEMS.map((raw, idx) => ({
    id: raw.id,
    family_id: 'fam-kwink',
    list_id: raw.list,
    title: raw.title,
    original_title: raw.original_title,
    type: raw.type,
    year: raw.year,
    director: raw.director,
    cast: raw.cast,
    synopsis: raw.synopsis,
    cover_url: raw.cover,
    reference_links: refs(raw.title, raw.original_title),
    tags: raw.tags,
    region: raw.region,
    created_by: raw.by,
    created_at: new Date(Date.parse(raw.at) + idx * 60000).toISOString(),
    updated_at: new Date(Date.parse(raw.at) + idx * 60000).toISOString()
  }));

  const personal = [
    { id: 'mi-1', member_id: 'mem-parent', item_id: 'itm-interstellar', status: 'watched', rating: 10, review: '第二次看仍然被结尾打动，配乐太好了。', created_at: T.r1, updated_at: T.r1 },
    { id: 'mi-2', member_id: 'mem-mother', item_id: 'itm-interstellar', status: 'watched', rating: 8, review: '物理设定看不太懂，但父女线很好哭。', created_at: T.r2, updated_at: T.r2 },
    { id: 'mi-3', member_id: 'mem-kid', item_id: 'itm-interstellar', status: 'want', rating: null, review: null, created_at: T.r3, updated_at: T.r3 },
    { id: 'mi-4', member_id: 'mem-mother', item_id: 'itm-parasite', status: 'watched', rating: 9, review: '后半段的转折非常狠，值得二刷。', created_at: T.r4, updated_at: T.r4 },
    { id: 'mi-5', member_id: 'mem-kid', item_id: 'itm-spirited-away', status: 'watched', rating: 9, review: '最喜欢锅炉爷爷那段。', created_at: T.r5, updated_at: T.r5 },
    { id: 'mi-6', member_id: 'mem-parent', item_id: 'itm-your-name', status: 'want', rating: null, review: null, created_at: T.r6, updated_at: T.r6 }
  ];

  return {
    schema: 1,
    families: [{ id: 'fam-kwink', name: 'Kwink 家', created_at: T.f }],
    members,
    sessions: [],
    lists,
    collaborators,
    items,
    memberItems: personal
  };
}

module.exports = { createSeed, DEMO_PASSWORD: 'lineup1234' };
