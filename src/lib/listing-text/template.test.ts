import { describe, expect, it } from 'vitest'
import type { Db } from '../../data/types'
import { setFigures } from './targets'
import { PLACEHOLDERS, figureValues, fillTemplate, placeholdersFor, setValues, tidyFilled, wrongKindPlaceholders } from './template'
import { baseDb, figure, release, sameNameDb } from './test-fixtures'

const db = baseDb
const fig = (id: string) => db.figures.find((f) => f.id === id)!
const rel = (id: string) => db.releases.find((r) => r.id === id)!
const fill = (text: string, values: Record<string, string> = {}) => fillTemplate(text, values).text

describe('the placeholder list', () => {
  it('has exactly the names in the specification, lower case, each with plain words', () => {
    expect(PLACEHOLDERS.map((p) => p.name)).toEqual(['name', 'variant', 'release', 'license', 'brand', 'edition', 'exclusive', 'box', 'line', 'type', 'feature', 'stickers', 'hero', 'chase'])
    for (const placeholder of PLACEHOLDERS) {
      expect(placeholder.label.length).toBeGreaterThan(3)
      expect(placeholder.kinds.length).toBeGreaterThan(0)
    }
  })

  it('offers {hero} and {chase} for a set only, and the one-figure details for a figure only', () => {
    const forFigure = placeholdersFor('figure').map((p) => p.name)
    const forSet = placeholdersFor('set').map((p) => p.name)
    expect(forFigure).toEqual(['name', 'variant', 'release', 'license', 'brand', 'edition', 'exclusive', 'box', 'line', 'type', 'feature', 'stickers'])
    expect(forSet).toEqual(['name', 'release', 'license', 'brand', 'edition', 'exclusive', 'hero', 'chase'])
  })

  it('points out a real placeholder used in the wrong kind of template', () => {
    expect(wrongKindPlaceholders('{name} {Hero} + {chase} {hero} {colour}', 'figure')).toEqual(['hero', 'chase'])
    expect(wrongKindPlaceholders('{name} {variant} [{box}] {hero}', 'set')).toEqual(['variant', 'box'])
    expect(wrongKindPlaceholders('{name} {variant}', 'figure')).toEqual([])
  })
})

describe('filling a template', () => {
  it('swaps each placeholder for its value', () => {
    expect(fillTemplate('{brand} PIX! {name} ({variant}) - {license}', { brand: 'Thrilljoy', name: 'Draco Malfoy', variant: 'Chase', license: 'Harry Potter' })).toEqual({
      text: 'Thrilljoy PIX! Draco Malfoy (Chase) - Harry Potter',
      unknown: [],
    })
  })

  it('ignores capitals and spaces inside the brackets', () => {
    expect(fill('{Name} / {VARIANT} / { name }', { name: 'Draco', variant: 'Chase' })).toBe('Draco / Chase / Draco')
    expect(fill('{name}', { NAME: 'Draco' })).toBe('Draco')
  })

  it('uses a value more than once', () => {
    expect(fill('{name}, {name} and {name}', { name: 'Draco' })).toBe('Draco, Draco and Draco')
  })

  it('leaves an unknown {word} exactly as typed and reports it once, in the order met', () => {
    const out = fillTemplate('{name} in {Colour} {size} {colour}', { name: 'Draco' })
    expect(out.text).toBe('Draco in {Colour} {size} {colour}')
    expect(out.unknown).toEqual(['Colour', 'size'])
  })

  it('does not take other curly brackets for placeholders', () => {
    const css = '<style>p { margin: 0 } .a{color:red}</style><p>{name}</p> {} {two words} {3d}'
    const out = fillTemplate(css, { name: 'Draco' })
    expect(out.text).toBe('<style>p { margin: 0 } .a{color:red}</style><p>Draco</p> {} {two words} {3d}')
    expect(out.unknown).toEqual([])
  })

  it('does not fill a placeholder that arrives inside a value', () => {
    expect(fill('{name} {variant}', { name: '{variant}', variant: 'Chase' })).toBe('{variant} Chase')
  })

  it('makes a known placeholder with no value empty, whether the value is missing, empty or only spaces', () => {
    expect(fill('A{exclusive}B', {})).toBe('AB')
    expect(fill('A{exclusive}B', { exclusive: '' })).toBe('AB')
    expect(fill('A{exclusive}B', { exclusive: '   ' })).toBe('AB')
    expect(fillTemplate('{hero}', {}).unknown).toEqual([])
  })

  it('trims the spaces at the ends of a value', () => {
    expect(fill('[{name}]', { name: '  Draco  ' })).toBe('[Draco]')
  })

  it('accepts a value under a name that is not in the list', () => {
    expect(fillTemplate('{name} {shelf}', { name: 'Draco', shelf: 'B2' })).toEqual({ text: 'Draco B2', unknown: [] })
  })

  it('gives back nothing for an empty template', () => {
    expect(fillTemplate('', { name: 'Draco' })).toEqual({ text: '', unknown: [] })
    expect(fill('{exclusive}', {})).toBe('')
  })
})

describe('tidying what an empty placeholder leaves behind', () => {
  const values = { brand: 'Thrilljoy', name: 'Aaron', license: 'Hamilton', edition: '3,000' }

  it('removes empty brackets and the dash left at the end', () => {
    expect(fill('{brand} PIX! {name} ({variant}) - {license} - {exclusive}', values)).toBe('Thrilljoy PIX! Aaron - Hamilton')
    expect(fill('{name} [{box}]', values)).toBe('Aaron')
    expect(fill('{name} ( {variant} ) [ {box} ] {license}', values)).toBe('Aaron Hamilton')
  })

  it('removes a separator left at the start of a line', () => {
    expect(fill('{exclusive} - {name}', values)).toBe('Aaron')
    expect(fill('{exclusive}, {name}', values)).toBe('Aaron')
    expect(fill('{exclusive} | {variant} | {name}', values)).toBe('Aaron')
  })

  it('removes a separator left at the end of a line', () => {
    expect(fill('{name} - {exclusive}', values)).toBe('Aaron')
    expect(fill('{name}, {exclusive}', values)).toBe('Aaron')
    expect(fill('{name} | {exclusive} | {variant}', values)).toBe('Aaron')
    expect(fill('{name} – {exclusive}', values)).toBe('Aaron')
  })

  it('leaves one separator where an empty placeholder doubled it', () => {
    expect(fill('{name} - {exclusive} - {license}', values)).toBe('Aaron - Hamilton')
    expect(fill('{name} | {exclusive} | {license}', values)).toBe('Aaron | Hamilton')
    expect(fill('{name}, {exclusive}, {license}', values)).toBe('Aaron, Hamilton')
    expect(fill('{name} - {exclusive} - {variant} - {license}', values)).toBe('Aaron - Hamilton')
    expect(fill('{name} - {exclusive} | {license}', values)).toBe('Aaron - Hamilton')
  })

  it('treats brackets that end up empty as an empty spot', () => {
    expect(fill('{name} - ({variant})', values)).toBe('Aaron')
    expect(fill('{name} ({variant} - {exclusive}) {license}', values)).toBe('Aaron Hamilton')
    expect(fill('{name} ({variant} - {license})', values)).toBe('Aaron (Hamilton)')
    expect(fill('{name} ({license} - {variant})', values)).toBe('Aaron (Hamilton)')
  })

  it('removes the space before punctuation', () => {
    expect(fill('{name} {variant}, {license} {exclusive}.', values)).toBe('Aaron, Hamilton.')
    expect(fill('{name} {variant}! {license} {variant}? {brand} {variant}; ok', values)).toBe('Aaron! Hamilton? Thrilljoy; ok')
    expect(fill('Edition {variant} : {edition}', values)).toBe('Edition: 3,000')
  })

  it('keeps a point that starts a number or a word, and a colon that starts something', () => {
    expect(fill('{name} weighs {variant} .5 lb', values)).toBe('Aaron weighs .5 lb')
    expect(fill('{name} {variant} :)', values)).toBe('Aaron :)')
    expect(fill('{name} {variant} .com', values)).toBe('Aaron .com')
    expect(fill('color: red {variant} !important', values)).toBe('color: red !important')
    expect(fill('{name} {variant} ...', values)).toBe('Aaron...')
    expect(fill('<p>{name} {variant} .</p>', values)).toBe('<p>Aaron.</p>')
    expect(fill('({name} {variant} !)', values)).toBe('(Aaron!)')
  })

  it('leaves a winking smiley alone, like the smiling one', () => {
    expect(fill('Thanks for looking ;)', values)).toBe('Thanks for looking ;)')
    expect(fill('Smile ;-) and bye', values)).toBe('Smile ;-) and bye')
    expect(fill('{name} {variant} ;)', values)).toBe('Aaron ;)')
    expect(tidyFilled('Thanks for looking ;)\nSmile ;-) and bye ;P')).toBe('Thanks for looking ;)\nSmile ;-) and bye ;P')
    // A semicolon that ends something still loses the space before it.
    expect(fill('a ; b', values)).toBe('a; b')
    expect(fill('{name} {variant} ;', values)).toBe('Aaron;')
    expect(fill('<p>{name} {variant} ;</p>', values)).toBe('<p>Aaron;</p>')
    expect(fill('{name} , {license} ,', values)).toBe('Aaron, Hamilton,')
  })

  it('removes a separator left dangling inside an HTML element', () => {
    // At the end of the element.
    expect(fill('<p>{name} - {exclusive}</p>', values)).toBe('<p>Aaron</p>')
    expect(fill('<p>{name}, {variant}, {exclusive}</p>', values)).toBe('<p>Aaron</p>')
    expect(fill('<li>{name} | {exclusive} | {variant}</li>', values)).toBe('<li>Aaron</li>')
    expect(fill('<b>{name}</b> - {exclusive}<br>', values)).toBe('<b>Aaron</b><br>')
    expect(fill('<td>{name} / {exclusive}</td><td>{license}</td>', values)).toBe('<td>Aaron</td><td>Hamilton</td>')
    // At the start of the element.
    expect(fill('<p>{exclusive} - {name}</p>', values)).toBe('<p>Aaron</p>')
    expect(fill('<p class="top">{exclusive} - <b>{name}</b></p>', values)).toBe('<p class="top"><b>Aaron</b></p>')
    expect(fill('<br>{exclusive}, {name}', values)).toBe('<br>Aaron')
    // Both sides empty: nothing is left between the tags, so the element goes too (see below).
    expect(fill('<li>{exclusive} / {variant}</li>', values)).toBe('')
    expect(fill('<td>{exclusive} / {variant}</td>', values)).toBe('<td></td>')
    // Doubled in the middle: one stays.
    expect(fill('<p>{name} - {exclusive} - {license}</p>', values)).toBe('<p>Aaron - Hamilton</p>')
    // The same lines without tags, for comparison.
    expect(fill('{name} - {exclusive}', values)).toBe('Aaron')
    expect(fill('{exclusive} - {name}', values)).toBe('Aaron')
  })

  it('removes a dash that touches the tag, where it starts or ends an HTML element beside an empty placeholder', () => {
    // A dash bullet right after an opening tag or a line break: the line goes, as "- {exclusive}" does without tags.
    expect(fill('<p>- {exclusive}</p>', values)).toBe('')
    expect(fill('<li>– {feature}</li>', values)).toBe('')
    expect(fill('<p class="note">— {exclusive}</p>', values)).toBe('')
    expect(fill('<p>{name}</p>\n<p>- {exclusive}</p>\n<p>{license}</p>', values)).toBe('<p>Aaron</p>\n<p>Hamilton</p>')
    expect(fill('{name}<br>- {exclusive}<br>{license}', values)).toBe('Aaron<br><br>Hamilton')
    expect(fill('{name}<br/>- {exclusive}', values)).toBe('Aaron<br/>')
    // A dash right before a closing tag or a line break.
    expect(fill('<li>{exclusive} -</li>', values)).toBe('')
    expect(fill('{name}<br>{exclusive} -<br>{license}', values)).toBe('Aaron<br><br>Hamilton')
    expect(fill('<p><b>{name}</b> {license} ({exclusive} /)</p>', values)).toBe('<p><b>Aaron</b> Hamilton</p>')
    // The same lines without tags, for comparison.
    expect(fill('- {exclusive}', values)).toBe('')
    expect(fill('{exclusive} -', values)).toBe('')
    // A dash bullet that still has words after it stays, filled in or not.
    expect(fill('<p>- {exclusive} {name}</p>', values)).toBe('<p>- Aaron</p>')
    expect(fill('<p>- {name}</p>', values)).toBe('<p>- Aaron</p>')
    expect(fill('{license}<br>- {exclusive} {name}<br>', values)).toBe('Hamilton<br>- Aaron<br>')
    // So does a dash with words before it: he typed it there himself.
    expect(fill('<p>{name} {exclusive} -</p>', values)).toBe('<p>Aaron -</p>')
    // A closing tag before the dash is not the start of anything: the words before it carry on, as in "Aaron- ".
    expect(fill('<b>{name}</b>- {exclusive}', values)).toBe('<b>Aaron</b>-')
    expect(fill('{name}- {exclusive}', values)).toBe('Aaron-')
    // Nor is an opening tag after the dash the end of anything.
    expect(fill('{exclusive} -<b>{name}</b>', values)).toBe('-<b>Aaron</b>')
    // A dash he typed with no placeholder beside it is never touched.
    expect(fill('<p>-</p>\n<li>- </li>\n{name}<br>-<br>{license}', values)).toBe('<p>-</p>\n<li>- </li>\nAaron<br>-<br>Hamilton')
  })

  it('takes out an element that its empty placeholders left with nothing inside, like empty brackets', () => {
    // An empty bullet or paragraph would show in the listing; the line goes, as "- {exclusive}" does without tags.
    expect(fill('<ul>\n<li>{exclusive}</li>\n<li>Limited to {edition}</li>\n<li>{variant} - {exclusive}</li>\n</ul>', values)).toBe('<ul>\n<li>Limited to 3,000</li>\n</ul>')
    expect(fill('<p>{name}</p>\n<p>{exclusive}</p>\n<p>{license}</p>', values)).toBe('<p>Aaron</p>\n<p>Hamilton</p>')
    expect(fill('<P class="note">{exclusive}</p>', values)).toBe('')
    // On a line with other words, and the dash that led to it goes with it.
    expect(fill('<b>{name}</b> - <i>{exclusive}</i>', values)).toBe('<b>Aaron</b>')
    expect(fill('<span>{exclusive}</span> - <span>{name}</span>', values)).toBe('<span>Aaron</span>')
    expect(fill('<b>{name}</b> <i>({variant})</i> {license}', values)).toBe('<b>Aaron</b> Hamilton')
    expect(fill('<ul><li>{exclusive}</li><li>{variant}</li></ul>{name}', values)).toBe('Aaron')
    // A table cell stays, or the columns after it would shift.
    expect(fill('<tr><td>Box</td><td>{exclusive}</td><td>{name}</td></tr>', values)).toBe('<tr><td>Box</td><td></td><td>Aaron</td></tr>')
    expect(fill('<tr><th>{exclusive}</th><th>{name}</th></tr>', values)).toBe('<tr><th></th><th>Aaron</th></tr>')
    // An empty element he typed himself is never touched, nor one that still holds words.
    expect(fill('<div style="height: 10px"></div><p></p> <td> </td>{name}', values)).toBe('<div style="height: 10px"></div><p></p> <td> </td>Aaron')
    expect(tidyFilled('<p></p>\n<li> </li>\n<b></b> - x')).toBe('<p></p>\n<li> </li>\n<b></b> - x')
    expect(fill('<p><b>Exclusive:</b> {exclusive}</p>', values)).toBe('<p><b>Exclusive:</b></p>')
    // Tags that do not match are left as typed.
    expect(fill('<b>{exclusive}</i> {name}', values)).toBe('<b></i> Aaron')
  })

  it('keeps a separator that still has words on both sides, whatever tags the words are wrapped in', () => {
    // The same answers as without the tags: "Aaron - Hamilton", "Thrilljoy - Aaron".
    expect(fill('{name} - {exclusive} <b>{license}</b>', values)).toBe('Aaron - <b>Hamilton</b>')
    expect(fill('<b>{brand}</b> {exclusive} - {name}', values)).toBe('<b>Thrilljoy</b> - Aaron')
    expect(fill('<a href="x">{name}</a> - {exclusive} <i>{license}</i>', values)).toBe('<a href="x">Aaron</a> - <i>Hamilton</i>')
    expect(fill('<p><b>{brand}</b> | {exclusive} | <b>{name}</b></p>', values)).toBe('<p><b>Thrilljoy</b> | <b>Aaron</b></p>')
  })

  it('keeps the space between two elements when the placeholder between them is empty', () => {
    expect(fill('<b>{name}</b> {variant} <i>{license}</i>', values)).toBe('<b>Aaron</b> <i>Hamilton</i>')
    expect(fill('<b>{name}</b> {variant} {license}', values)).toBe('<b>Aaron</b> Hamilton')
    expect(fill('{name} {variant} <b>{license}</b>', values)).toBe('Aaron <b>Hamilton</b>')
    // Just inside an element the space goes with the empty spot.
    expect(fill('<p>{variant} {name}</p>', values)).toBe('<p>Aaron</p>')
    expect(fill('<p>{name} {variant}</p>', values)).toBe('<p>Aaron</p>')
    expect(fill('{name} {variant}<br>', values)).toBe('Aaron<br>')
  })

  it('does not take a "less than" or "greater than" sign, or an arrow, for a tag', () => {
    expect(fill('{name} -> {variant}', values)).toBe('Aaron ->')
    expect(fill('{name} > {variant} - {license}', values)).toBe('Aaron > - Hamilton')
    expect(fill('{name} - {variant} < {license}', values)).toBe('Aaron - < Hamilton')
  })

  it('removes a separator left dangling before the full stop that ends the sentence', () => {
    expect(fill('{name} - {exclusive}.', values)).toBe('Aaron.')
    expect(fill('{name}, {exclusive}!', values)).toBe('Aaron!')
    expect(fill('{name} - {exclusive}. Ships fast.', values)).toBe('Aaron. Ships fast.')
    expect(fill('({name} - {exclusive}.)', values)).toBe('(Aaron.)')
    expect(fill('<p>{name} | {exclusive}.</p>', values)).toBe('<p>Aaron.</p>')
    expect(fill('{name} - {exclusive}...', values)).toBe('Aaron...')
    // A point that starts a number or a word is words, so the dash still has something to separate.
    expect(fill('{name} - {exclusive} .5 oz', values)).toBe('Aaron - .5 oz')
    expect(fill('{name} - {exclusive} .com', values)).toBe('Aaron - .com')
  })

  it('never touches a hyphen inside a word or a comma inside a number', () => {
    expect(fill('Spider-Man {variant}', values)).toBe('Spider-Man')
    expect(fill('{variant} Spider-Man', values)).toBe('Spider-Man')
    expect(fill('Limited to {edition} {exclusive}', values)).toBe('Limited to 3,000')
  })

  it('keeps the separators he typed himself, such as a list of dashes', () => {
    const template = '- Brand: {brand}\n- {exclusive}\n- Limited to {edition}\n- {variant} figure'
    expect(fill(template, values)).toBe('- Brand: Thrilljoy\n- Limited to 3,000\n- figure')
    expect(fill('| {name} |', values)).toBe('| Aaron |')
    expect(fill('{name} - - {license}', values)).toBe('Aaron - - Hamilton')
  })

  it('collapses spaces and tabs and trims each line', () => {
    expect(fill('  {name}   {variant}  \t {license}\t\n\t{brand}  ', values)).toBe('Aaron Hamilton\nThrilljoy')
  })

  it('keeps line breaks, and a blank line between paragraphs', () => {
    expect(fill('{name}\n\n{license}\n{brand}', values)).toBe('Aaron\n\nHamilton\nThrilljoy')
    expect(fill('{name}\r\n\r\n{license}\r{brand}', values)).toBe('Aaron\n\nHamilton\nThrilljoy')
  })

  it('drops a line that its empty placeholders left with nothing', () => {
    expect(fill('{name}\n{exclusive}\n{license}', values)).toBe('Aaron\nHamilton')
    expect(fill('{name}\nExclusive: {exclusive}\n{license}', values)).toBe('Aaron\nExclusive:\nHamilton')
    expect(fill('{name}\n({variant}) - {exclusive}\n{license}', values)).toBe('Aaron\nHamilton')
  })

  it('does not leave two blank lines where a dropped line stood between blank lines', () => {
    expect(fill('{name}\n\n{exclusive}\n\n{license}', values)).toBe('Aaron\n\nHamilton')
    expect(fill('{name}\n\n{exclusive}\n{license}', values)).toBe('Aaron\n\nHamilton')
    expect(fill('{name}\n{exclusive}\n\n{license}', values)).toBe('Aaron\n\nHamilton')
  })

  it('makes three or more blank lines one, and leaves two alone', () => {
    expect(fill('{name}\n\n\n\n{license}', values)).toBe('Aaron\n\nHamilton')
    expect(fill('{name}\n\n\n\n\n\n{license}', values)).toBe('Aaron\n\nHamilton')
    expect(fill('{name}\n\n\n{license}', values)).toBe('Aaron\n\n\nHamilton')
  })

  it('drops blank lines at the very start and end', () => {
    expect(fill('\n\n{name}\n{license}\n\n', values)).toBe('Aaron\nHamilton')
    expect(fill('{exclusive}\n\n{name}\n\n{variant}', values)).toBe('Aaron')
  })
})

describe('tidyFilled on its own', () => {
  it('tidies spaces, punctuation, empty brackets and blank lines', () => {
    expect(tidyFilled('  A   B ,  C .\n\n\n\n\n D () [] E  ')).toBe('A B, C.\n\nD E')
  })

  it('leaves alone every separator in text that had no empty placeholder', () => {
    expect(tidyFilled('- one\n- two | three -\n, four')).toBe('- one\n- two | three -\n, four')
  })

  it('gives back nothing for nothing', () => {
    expect(tidyFilled('')).toBe('')
    expect(tidyFilled(' \n\t\n')).toBe('')
  })
})

describe('the values for one figure', () => {
  it('fills every placeholder for a Thrilljoy figure', () => {
    expect(figureValues(db, fig('f-draco'))).toEqual({
      name: 'Draco Malfoy', variant: 'Chase', release: 'PIX! Harry Potter', license: 'Harry Potter', brand: 'Thrilljoy', edition: '3,000', exclusive: 'Hot Topic',
      box: '', line: '', type: '', feature: '', stickers: '', hero: '', chase: '',
    })
  })

  it('uses the label of a stand-alone figure as its name, and no variant for Standard', () => {
    expect(figureValues(db, fig('f-burr'))).toEqual({
      name: 'Aaron Burr #02', variant: '', release: 'Aaron Burr', license: 'Hamilton', brand: 'Funko', edition: '', exclusive: '',
      box: '02', line: 'Pop! Broadway', type: 'Pop! Vinyl', feature: 'Glow in the dark', stickers: 'Funko Shop Exclusive', hero: '', chase: '',
    })
  })

  it('keeps a stand-alone figure’s variant when it is not Standard', () => {
    const values = figureValues(db, fig('f-king'))
    expect(values.name).toBe('King George #05 (Chase)')
    expect(values.variant).toBe('Chase')
    expect(values.box).toBe('05')
  })

  it('treats "standard" in any capitals as no variant', () => {
    expect(figureValues(db, figure('x', 'r-burr', 'X', ' standard ')).variant).toBe('')
  })

  it('writes the edition size with commas, and nothing when it is unknown', () => {
    const sized = (edition_size: number | null): Db => ({ ...db, releases: [release('r', 'R', { edition_size })], figures: [figure('f', 'r', 'F', 'Hero')] })
    const edition = (size: number | null) => figureValues(sized(size), figure('f', 'r', 'F', 'Hero')).edition
    expect(edition(500)).toBe('500')
    expect(edition(3000)).toBe('3,000')
    expect(edition(12500)).toBe('12,500')
    expect(edition(1250000)).toBe('1,250,000')
    expect(edition(null)).toBe('')
  })

  it('gives empty release details when the release or brand is missing', () => {
    const values = figureValues({ ...db, releases: [], brands: [] }, fig('f-draco'))
    expect(values.name).toBe('Draco Malfoy')
    expect([values.release, values.license, values.brand, values.edition, values.exclusive]).toEqual(['', '', '', '', ''])
  })

  it('fills a whole template for a Thrilljoy figure and for a Pop', () => {
    const template = '{brand} {name} {variant} #{box} - {line} - {type} - {license} - {feature} - {stickers} - LE {edition} - {exclusive} Exclusive'
    expect(fill(template, figureValues(db, fig('f-draco')))).toBe('Thrilljoy Draco Malfoy Chase # - Harry Potter - LE 3,000 - Hot Topic Exclusive')
    expect(fill(template, figureValues(db, fig('f-burr')))).toBe('Funko Aaron Burr #02 #02 - Pop! Broadway - Pop! Vinyl - Hamilton - Glow in the dark - Funko Shop Exclusive - LE - Exclusive')
    expect(fill('{brand} {name} ({variant}) - {release} [{exclusive}]', figureValues(db, fig('f-cat')))).toBe('Thrilljoy Lucky Cat (Hero) - PIX! Lucky Cat [Chalice Collectibles]')
  })
})

describe('the values for a set', () => {
  it('joins the names, names the Hero and the Chase, and leaves one-figure details empty', () => {
    expect(setValues(db, rel('r-hp'), setFigures(db, 'r-hp'))).toEqual({
      name: 'Bellatrix + Draco Malfoy', variant: '', release: 'PIX! Harry Potter', license: 'Harry Potter', brand: 'Thrilljoy', edition: '3,000', exclusive: 'Hot Topic',
      box: '', line: '', type: '', feature: '', stickers: '', hero: 'Bellatrix', chase: 'Draco Malfoy',
    })
  })

  it('finds the Hero and the Chase whatever order the figures come in', () => {
    const values = setValues(db, rel('r-hp'), [fig('f-draco'), fig('f-bella')])
    expect(values.name).toBe('Draco Malfoy + Bellatrix')
    expect(values.hero).toBe('Bellatrix')
    expect(values.chase).toBe('Draco Malfoy')
  })

  it('uses the Hero and Chase of a release of three', () => {
    const values = setValues(db, rel('r-three'), setFigures(db, 'r-three'))
    expect(values.name).toBe('Beetlejuice + Beetlejuice (striped)')
    expect(values.hero).toBe('Beetlejuice')
    expect(values.chase).toBe('Beetlejuice (striped)')
    expect(values.edition).toBe('12,500')
  })

  it('falls back to the first and second figure when there is no Hero or Chase', () => {
    const values = setValues(db, rel('r-odd'), setFigures(db, 'r-odd'))
    expect(values.name).toBe('Abe + Bea')
    expect(values.hero).toBe('Abe')
    expect(values.chase).toBe('Bea')
  })

  it('says a name the Hero and the Chase share once in {name}, and keeps it in {hero} and {chase}', () => {
    const values = setValues(sameNameDb, sameNameDb.releases.find((r) => r.id === 'r-snow')!, setFigures(sameNameDb, 'r-snow'))
    expect(values).toMatchObject({ name: 'Jon Snow', hero: 'Jon Snow', chase: 'Jon Snow', license: 'Game of Thrones' })
    expect(fill('{brand} PIX! {name} Hero + Chase Set {license}', values)).toBe('Thrilljoy PIX! Jon Snow Hero + Chase Set Game of Thrones')
    expect(fill('{hero} Hero + {chase} Chase', values)).toBe('Jon Snow Hero + Jon Snow Chase')
    // Capitals and spaces at the ends do not make it a different name; the first spelling is used.
    const shouty = setValues(db, rel('r-odd'), [figure('h', 'r-odd', 'Jon Snow', 'Hero'), figure('c', 'r-odd', ' JON SNOW ', 'Chase')])
    expect(shouty.name).toBe('Jon Snow')
    // Names that only start alike are both said.
    expect(setValues(db, rel('r-three'), setFigures(db, 'r-three')).name).toBe('Beetlejuice + Beetlejuice (striped)')
  })

  it('never names the same figure as both Hero and Chase', () => {
    const chase = figure('c', 'r-odd', 'Only Chase', 'Chase')
    const other = figure('o', 'r-odd', 'Other', 'Gold')
    expect(setValues(db, rel('r-odd'), [chase, other])).toMatchObject({ hero: 'Other', chase: 'Only Chase' })
    const hero = figure('h', 'r-odd', 'Only Hero', 'Hero')
    expect(setValues(db, rel('r-odd'), [other, hero])).toMatchObject({ hero: 'Only Hero', chase: 'Other' })
  })

  it('copes with one figure or none', () => {
    expect(setValues(db, rel('r-one'), [fig('f-cat')])).toMatchObject({ name: 'Lucky Cat', hero: 'Lucky Cat', chase: '' })
    expect(setValues(db, rel('r-one'), [])).toMatchObject({ name: '', hero: '', chase: '', release: 'PIX! Lucky Cat' })
  })

  it('fills a whole set template', () => {
    const values = setValues(db, rel('r-hp'), setFigures(db, 'r-hp'))
    const template = '{brand} {release} Set of 2: {hero} (Hero) + {chase} (Chase) {variant} [{box}] - {license} - LE {edition} - {exclusive}'
    expect(fill(template, values)).toBe('Thrilljoy PIX! Harry Potter Set of 2: Bellatrix (Hero) + Draco Malfoy (Chase) - Harry Potter - LE 3,000 - Hot Topic')
    expect(fill('{name} ({line} {type} {feature} {stickers})', values)).toBe('Bellatrix + Draco Malfoy')
  })
})
