"""Russian table vocabulary for the fixed fields of SRD 5.1 stat blocks."""


def glossary(pairs):
    return dict(line.split('|') for line in pairs.strip().splitlines())


FIELD_NAMES = glossary("""
Armor Class|Класс Доспеха
Hit Points|Хиты
Speed|Скорость
STR DEX CON INT WIS CHA|СИЛ ЛОВ ТЕЛ ИНТ МДР ХАР
Saving Throws|Спасброски
Skills|Навыки
Damage Vulnerabilities|Уязвимость к урону
Damage Resistances|Сопротивление урону
Damage Resistance|Сопротивление урону
Damage Immunities|Иммунитет к урону
Condition Immunities|Иммунитет к состояниям
Senses|Чувства
Languages|Языки
Challenge|Показатель опасности
""")

ALIGNMENTS = glossary("""
unaligned|без мировоззрения
any alignment|любое мировоззрение
any chaotic alignment|любое хаотичное мировоззрение
any evil alignment|любое злое мировоззрение
any non-good alignment|любое недоброе мировоззрение
any non-lawful alignment|любое незаконопослушное мировоззрение
chaotic evil|хаотично-злое мировоззрение
chaotic good|хаотично-доброе мировоззрение
chaotic neutral|хаотично-нейтральное мировоззрение
lawful evil|законопослушно-злое мировоззрение
lawful good|законопослушно-доброе мировоззрение
lawful neutral|законопослушно-нейтральное мировоззрение
neutral|нейтральное мировоззрение
neutral evil|нейтрально-злое мировоззрение
neutral good|нейтрально-доброе мировоззрение
neutral good (50%) or neutral evil (50%)|нейтрально-доброе (50%) или нейтрально-злое (50%) мировоззрение
""")

SIZES = {
    'tiny': ('крошечный', 'крошечная', 'крошечное'),
    'small': ('маленький', 'маленькая', 'маленькое'),
    'medium': ('средний', 'средняя', 'среднее'),
    'large': ('большой', 'большая', 'большое'),
    'huge': ('огромный', 'огромная', 'огромное'),
    'gargantuan': ('громадный', 'громадная', 'громадное'),
}
TYPE_GENDER = {'aberration': 1, 'fey': 1, 'ooze': 1, 'undead': 1, 'fiend': 2, 'monstrosity': 2, 'plant': 2}
TAGS = glossary("""
titan|титан
demon|демон
devil|дьявол
shapechanger|перевёртыш
any race|любая раса
dwarf|дварф
elf|эльф
gnoll|гнолл
goblinoid|гоблиноид
grimlock|гримлок
human|человек
lizardfolk|людоящер
merfolk|мерфолк
orc|орк
sahuagin|сахуагин
gnome|гном
kobold|кобольд
""")

COMMON_FIELDS = glossary("""
natural armor|природный доспех
armor scraps|обломки доспехов
barding scraps|обломки конского доспеха
patchwork armor|лоскутный доспех
breastplate|кираса
chain mail|кольчуга
chain shirt|кольчужная рубаха
hide armor|шкурный доспех
leather armor|кожаный доспех
scale mail|чешуйчатый доспех
studded leather|проклёпанный кожаный доспех
plate|латы
splint|наборный доспех
shield|щит
while prone|в положении лёжа
with barkskin|под действием «Дубовой коры»
with mage armor|под действием «Доспехов мага»
in humanoid form|в облике гуманоида
in bear and hybrid form|в облике медведя и в гибридном облике
in bear or hybrid form|в облике медведя или в гибридном облике
in boar or hybrid form|в облике кабана или в гибридном облике
in wolf or hybrid form|в облике волка или в гибридном облике
in boar form|в облике кабана
in tiger form|в облике тигра
in wolf form|в облике волка
ft.|фт
burrow|копание
climb|лазанье
fly|полёт
swim|плавание
hover|парение
Str|СИЛ
Dex|ЛОВ
Con|ТЕЛ
Int|ИНТ
Wis|МДР
Cha|ХАР
Acrobatics|Акробатика
Arcana|Магия
Athletics|Атлетика
Deception|Обман
History|История
Insight|Проницательность
Intimidation|Запугивание
Investigation|Анализ
Medicine|Медицина
Nature|Природа
Perception|Внимательность
Performance|Выступление
Persuasion|Убеждение
Religion|Религия
Sleight of Hand|Ловкость рук
Stealth|Скрытность
Survival|Выживание
in dim light or darkness|при тусклом свете или в темноте
blindsight|слепое зрение
darkvision|тёмное зрение
tremorsense|чувство вибрации
truesight|истинное зрение
blind beyond this radius|слеп за пределами этого радиуса
passive Perception|пассивная Внимательность
rat form only|только в облике крысы
or|или
while deafened|в состоянии «Оглох»
XP|ед. опыта
""")

PROTECTIONS = glossary("""
acid|кислота
bludgeoning|дробящий
cold|холод
fire|огонь
lightning|электричество
necrotic|некротический
piercing|колющий
poison|яд
psychic|психический
radiant|излучение
slashing|рубящий
thunder|звук
blinded|ослеплён
charmed|очарован
deafened|оглох
exhaustion|истощение
frightened|испуган
grappled|схвачен
paralyzed|парализован
petrified|окаменел
poisoned|отравлен
prone|лёжа
restrained|опутан
stunned|ошеломлён
unconscious|без сознания
bludgeoning, piercing, and slashing from nonmagical attacks|дробящий, колющий и рубящий от немагических атак
bludgeoning, piercing, and slashing from nonmagical attacks that aren't adamantine|дробящий, колющий и рубящий от немагических атак без адамантина
bludgeoning, piercing, and slashing from nonmagical attacks that aren't silvered|дробящий, колющий и рубящий от немагических атак без серебрения
bludgeoning, piercing, and slashing from nonmagical attacks not made with silvered weapons|дробящий, колющий и рубящий от немагических атак, совершённых не посеребрённым оружием
piercing and slashing from nonmagical attacks that aren't adamantine|колющий и рубящий от немагических атак без адамантина
piercing from magic weapons wielded by good creatures|колющий от магического оружия в руках добрых существ
damage from spells|урон от заклинаний
nonmagical bludgeoning, piercing, and slashing (from stoneskin)|немагический дробящий, колющий и рубящий (под действием «Каменной кожи»)
""")

LANGUAGES = glossary("""
Abyssal|Бездны
Aquan|Акван
Auran|Ауран
Blink Dog|язык мерцающих псов
Celestial|Небесный
Common|Общий
Deep Speech|Глубинная речь
Draconic|Драконий
Druidic|Друидический
Dwarvish|Дварфский
Elvish|Эльфийский
Giant|Великаний
Giant Eagle|язык гигантских орлов
Giant Elk|язык гигантских лосей
Giant Owl|язык гигантских сов
Gnoll|Гноллий
Gnomish|Гномий
Goblin|Гоблинский
Ignan|Игнан
Infernal|Инфернальный
Orc|Орочий
Otyugh|язык отигов
Primordial|Первичный
Sahuagin|язык сахуагинов
Sphinx|язык сфинксов
Sylvan|Сильван
Terran|Терран
Thieves' cant|Воровской жаргон
Undercommon|Подземный
Winter Wolf|язык зимних волков
Worg|язык воргов
all|все
telepathy|телепатия
ft.|фт
works only with creatures that understand Abyssal|действует только на существ, понимающих язык Бездны
understands|понимает
understands Abyssal|понимает язык Бездны
understands Deep Speech|понимает Глубинную речь
understands all languages it knew in life|понимает все языки, которые знал при жизни
understands the languages it knew in life|понимает языки, которые знал при жизни
understands commands given in any language|понимает команды на любом языке
understands the languages of its creator|понимает языки своего создателя
but can't speak them|но не говорит на них
but can't speak it|но не говорит на нём
but can't speak|но не говорит
but doesn't speak it|но не говорит на нём
can't speak in bear form|не говорит в облике медведя
can't speak in boar form|не говорит в облике кабана
can't speak in rat form|не говорит в облике крысы
can't speak in tiger form|не говорит в облике тигра
can't speak in wolf form|не говорит в облике волка
plus up to five other languages|и до пяти других языков
plus any two languages|и ещё два любых языка
any four languages|четыре любых языка
any languages it knew in life|любые языки, которые знал при жизни
any one language|один любой язык
usually Common|обычно Общий
any six languages|шесть любых языков
any two languages|два любых языка
one language known by its creator|один язык, известный его создателю
the languages it knew in life|языки, которые знал при жизни
and|и
""")

ATTACK_NAMES = glossary("""
Tentacle|Щупальце
Tail|Хвост
Mace|Булава
Greatsword|Двуручный меч
Slaying Longbow|Смертоносный длинный лук
Slam|Удар
Longsword|Длинный меч
Smother|Удушение
Bite|Укус
Warhammer|Боевой молот
Constrict|Сдавливание
Morningstar|Моргенштерн
Javelin|Метательное копьё
Pike|Пика
Hooves|Копыта
Longbow|Длинный лук
Horns|Рога
Claws|Когти
Pincer|Клешня
Crush|Раздавливание
Whip|Кнут
Fist|Кулак
Claw|Коготь
Beak|Клюв
Talons|Когти
Hurl Flame|Метание пламени
Beard|Борода
Glaive|Глефа
Sting|Жало
Chain|Цепь
Fork|Вилы
Gore|Удар рогами
Stomp|Топот
Club|Дубинка
War Pick|Боевая кирка
Touch|Касание
Shortsword|Короткий меч
Hand Crossbow|Ручной арбалет
Web|Паутина
Battleaxe|Боевой топор
Rotting Touch|Гнилостное касание
Scimitar|Скимитар
Withering Touch|Иссушающее касание
Rock|Камень
Greataxe|Секира
Greatclub|Палица
Bites|Укусы
Spear|Копьё
Poisoned Dart|Отравленный дротик
Shortbow|Короткий лук
Sword|Меч
Tentacles|Щупальца
Spiked Bone Club|Шипастая костяная дубинка
Heavy Crossbow|Тяжёлый арбалет
Dagger|Кинжал
Sling|Праща
Intoxicating Touch|Одурманивающее касание
Paralyzing Touch|Парализующее касание
Heavy Club|Тяжёлая дубинка
Spiked Shield|Шипастый щит
Maul|Молот
Tusks|Клыки
Tail Spike|Шип хвоста
Snake Hair|Змеиные волосы
Harpoon|Гарпун
Pseudopod|Ложноножка
Rotting Fist|Гниющий кулак
Spit Poison|Плевок ядом
Tail Stinger|Жало хвоста
Tendril|Отросток
Ram|Таран
Strength Drain|Вытягивание Силы
Life Drain|Вытягивание жизни
Blood Drain|Высасывание крови
Horn|Рог
Unarmed Strike|Безоружный удар
Shock|Разряд
Stinger|Жало
Rake|Рвущий удар
Tusk|Бивень
Beaks|Клювы
Light Crossbow|Лёгкий арбалет
Quarterstaff|Боевой посох
Shield Bash|Удар щитом
Rapier|Рапира
""")

ATTACK_NOTES = glossary("""
Bite in Beast Form|укус в облике зверя
Recharge 5–6|перезарядка 5–6
Hag Form Only|только в облике карги
Bear or Hybrid Form Only|только в облике медведя или в гибридном облике
Humanoid or Hybrid Form Only|только в облике гуманоида или в гибридном облике
Boar or Hybrid Form Only|только в облике кабана или в гибридном облике
Rat or Hybrid Form Only|только в облике крысы или в гибридном облике
Tiger or Hybrid Form Only|только в облике тигра или в гибридном облике
Wolf or Hybrid Form Only|только в облике волка или в гибридном облике
Hybrid Form Only|только в гибридном облике
Humanoid Form Only|только в облике гуманоида
Oni Form Only|только в облике они
Fiend Form Only|только в облике исчадия
Vampire Form Only|только в облике вампира
Bat or Vampire Form Only|только в облике летучей мыши или вампира
""")

# SRD 5.1 pp. 370, 372, 374, 378, 384. Use the creature's anatomy.
ATTACK_NAME_OVERRIDES = {
    'crab': {'Claw': 'Клешня'},
    'elephant': {'Gore': 'Удар бивнями'},
    'giant-crab': {'Claw': 'Клешня'},
    'giant-scorpion': {'Claw': 'Клешня'},
    'mammoth': {'Gore': 'Удар бивнями'},
}

ATTACK_REACH = glossary("""
to hit with shillelagh|к попаданию с «Дубинкой»
to hit|к попаданию
reach|досягаемость
range|дистанция
ranged|дистанция
ft.|фт
or|или
and|и
one target|одна цель
one Medium or smaller creature|одно существо Среднего или меньшего размера
one Large or smaller creature|одно существо Большого или меньшего размера
one creature|одно существо
one prone creature|одно существо в положении лёжа
one willing creature, or a creature that is grappled by the vampire, incapacitated, or restrained|одно согласное существо либо существо, которое схвачено вампиром, недееспособно или опутано
one target not grappled by the crocodile|одна цель, которую крокодил не держит в захвате
one creature in the swarm's space|одно существо в пространстве роя
one target in the swarm's space|одна цель в пространстве роя
""")

DAMAGE = glossary("""
acid|урона кислотой
bludgeoning|дробящего урона
cold|урона холодом
fire|урона огнём
force|урона силовым полем
lightning|урона электричеством
lightning or thunder|урона электричеством или звуком
necrotic|некротического урона
piercing|колющего урона
poison|урона ядом
psychic|психического урона
radiant|урона излучением
slashing|рубящего урона
thunder|урона звуком
poison or psychic|урона ядом или психического урона
""")

SPELL_NOTES = glossary("""
air elemental only|только воздушный элементаль
fire elemental only|только огненный элементаль
can create wine instead of water|может сотворить вино вместо воды
any humanoid form|любой облик гуманоида
self only|только на себя
""")
