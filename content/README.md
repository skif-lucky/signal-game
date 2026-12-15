# Контент

Тут лежатимуть дані гри: локації, предмети, зброя, вороги, таблиці луту, тексти, квести.

Правило (SPEC, `ТЕХ-03`): лише файли даних (CSV або JSON), **без коду**. Таблиці можна правити в Excel.

## Як заповнювати таблиці CSV

- Перший рядок — назви колонок (латиницею, як у схемі).
- Роздільник — «;» (так зберігає український Excel) або «,». Гра визначає сама.
- Дробові числа — з комою або крапкою: `0,4` і `0.4` однаково.
- Так/ні — `так` / `ні` (також `true` / `false`, `1` / `0`).
- Список у клітинці — через вертикальну риску: `5.45|5.45AP`.
- Ідентифікатор (`id`) — латиницею, без пробілів, унікальний: `ak74`, `bandit_novice`.

Якщо в таблиці помилка, гра покаже всі проблеми одразу, наприклад:

```
Файл weapons.csv, рядок 3, колонка «damage»: очікується ціле число, а написано «тридцять»
```

## Таблиці

| Файл | Що в ньому | Колонки |
|---|---|---|
| `items.csv` | Усі предмети гри: те, що потрібно інвентарю | `id`, `name` — назва, `category` — вид (weapon, ammo, medical…), `weight` — кг за штуку, `stack` — скільки в одній стопці (1 — не складається), `slot` — куди вдягається, `belt` — можна на пояс (так/ні), `backpackSlots` — слоти рюкзака, `maxCondition` — максимальний стан (для зброї й броні), `lootCategory` — категорія луту (food, medicine, ammo, weapons, electronics, tech, materials, fuel; порожньо — не трапляється в луті), `lootWeight` — як часто трапляється в своїй категорії, `lootMin`/`lootMax` — скільки штук за раз, `price` — ціна в кредитах, `note` — примітка |
| `item_effects.csv` | Що робить предмет при використанні | `id` (з items.csv), `minutes` — час використання, `hp`, `satiety`, `water` — скільки додає (може бути мінус), `bleed` — яку кровотечу лікує (light / heavy), `splint` — знімає перелом (так/ні), `painkillerMinutes` — скільки хвилин діє знеболення |
| `enemies.csv` | Вороги (з таблиці «Вороги») | `id`, `name`, `group` (marauders, bandits, deserters, military, animals), `attitude` (hostile — ворожий, neutral — нейтральний, territorial — ворожий на своїй території), `groupMin`/`groupMax` — скільки в групі, `joins` — з'являється лише разом з цим ворогом, `hp`, `attack` — опис атаки, `armorMin`/`armorMax` — клас броні, `speed` — м за хід, `grenades`, `locations` — id локацій через «\|», `drops`, `xp`, `hint` — підказка в бою, `weapons` — чим стріляє (id з weapons.csv через «\|», одна навмання), `biteDamage` — шкода укусу (тварини), `biteEffect` — що ще робить укус (bleed — кровотеча, radiation — радіація), `small` — «дрібна тварина»: бій з нею не витрачає пачку (так/ні), `surround` — зграя оточує, атакує з різних напрямків (так/ні), `mvp` — є в першій версії (так/ні), `note` |
| `shelter_modules.csv` | Модулі укриття (з таблиці «Модулі укриття», аркуш «Опис модулів») | `id`, `name`, `noPower` — що без енергії (works — працює, reduced — гірше, disabled — не працює), `maxLevel` — скільки рівнів, `mvp` — є в першій версії (так/ні), `note` |
| `shelter_levels.csv` | Рівні модулів (аркуш «Рівні модулів»): по рядку на рівень | `module` — id модуля, `level`, `requiresModules` — потрібні рівні інших модулів (`generator:1\|lighting:2`), `requiresStats` — навички й характеристики (`technical:5\|strength:20`; id: technical, observation, metabolism, medicine, strength, endurance, health, accuracy, playerLevel), `requiresItems` — предмети зі складу (`bolts:2\|nuts:2`, id з items.csv), `credits`, `minutes` — реальних хвилин, `stashSlots` — скільки слотів складу дає рівень (лише «Склад»), `effect` — опис ефекту, `note` |
| `grenades.csv` | Гранати в бою (SPEC БІЙ-21) | `id` (з items.csv), `type` (frag — осколкова, stun — оглушувальна, smoke — димова), `damage` — шкода тим, хто у вибраному напрямку, `missFactor` — частка шкоди тим, хто відійшов в інший бік, `knockback` — відкидання, м, `turns` — ходів оглушення чи диму, `range` — далі не докинути, м |
| `start_kit.csv` | Стартовий набір нової гри (📝 для тесту) | `place` — куди (equipment — спорядження, belt — пояс, backpack — рюкзак, container — контейнер, stash — склад), `slot` — слот спорядження (weapon1, weapon2, armor, helmet, backpack…), `id` (з items.csv), `qty` — скільки, `note` |
| `loot_weights.csv` | Ваги категорій луту для кожного типу локації (SPEC ЛУТ-03, 04) | `locationType`, `name`, далі по колонці на категорію |

| `weapons.csv` | Бойові числа зброї | `id`, `class` — клас (pistol, smg, shotgun, rifle, dmr, sniper, mg, axe, knife), `caliber` — калібр (порожньо для холодної), `damage` — шкода кулі, `shots` — кулі за хід, `accuracy` — точність 0–1, `range` — ефективна дальність, м, `wearPerFight` — знос за бій |
| `ammo.csv` | Патрони | `id`, `caliber`, `type` (basic, plus, ap, expansive), `damageMult` — множник шкоди, `penetration` — клас пробиття 0–6, `accuracyMult`, `bleedBonus` — додатковий шанс кровотечі, `packSize` — скільки патронів у пачці (на бій іде одна пачка) |
| `armor.csv` | Броня й шоломи | `id`, `armorClass` — клас захисту 1–6, `covers` — torso (броня) або head (шолом) |

Бойові числа зброї, патронів і броні — в окремих таблицях (`weapons.csv`, `ammo.csv`, `armor.csv`), з тим самим `id`, що в `items.csv`.

## locations.json — локації

Файл JSON (не таблиця), бо в локації є сітка й списки зон. Клітинка записується як `[x, y]`: x — стовпець зліва направо, y — рядок згори вниз, від 0. На екрані `[0, 0]` показується як «А1».

| Поле | Що означає |
|---|---|
| `id`, `name` | Ідентифікатор і назва |
| `lootType` | Рядок з `loot_weights.csv`, за яким генерується лут |
| `travelMinutes` | Скільки хвилин дорога з укриття (і назад) |
| `unlock` | Коли відкривається: `{ "start": true }`, `{ "level": 2 }`, `{ "quest": "signal_1" }` |
| `size` | `[ширина, висота]` сітки |
| `entry` | Клітинка, де гравець з'являється |
| `zones` | Зони: `id`, `name`, `cell`, `danger` (safe / medium / danger), `exit: true` — звідси можна повернутися в укриття |
| `links` | Переходи: з клітинки `cell` на локацію `to`, клітинку `toCell`, за `minutes` хвилин |

Якщо щось не так (клітинка поза сіткою, немає зони виходу тощо), гра покаже список помилок замість запуску.
