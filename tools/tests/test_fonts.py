import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('font_tool',ROOT/'tools/subset-fonts.py')
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def make_font(file,characters):
    builder=FontBuilder(1000,isTTF=True)
    order=['.notdef']+[f'u{ord(c):04X}' for c in characters]
    builder.setupGlyphOrder(order)
    glyphs={}
    for name in order:
        pen=TTGlyphPen(None);pen.moveTo((50,0));pen.lineTo((450,0));pen.lineTo((450,700));pen.lineTo((50,700));pen.closePath();glyphs[name]=pen.glyph()
    builder.setupGlyf(glyphs)
    builder.setupHorizontalMetrics({name:(500,0) for name in order})
    builder.setupHorizontalHeader(ascent=800,descent=-200)
    builder.setupCharacterMap({ord(c):f'u{ord(c):04X}' for c in characters})
    builder.setupNameTable({'familyName':'TestFont','styleName':'Regular','uniqueFontIdentifier':'Fixture','fullName':'TestFont Regular','psName':'TestFont-Regular','version':'Version 1.0','copyright':'Test fixture'})
    builder.setupOS2(sTypoAscender=800,sTypoDescender=-200,usWinAscent=800,usWinDescent=200)
    builder.setupPost();builder.setupMaxp();builder.save(file)

class FontContracts(unittest.TestCase):
    def setUp(self):
        (ROOT/'work').mkdir(exist_ok=True)
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'work');self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);(self.root/'LICENSE.txt').write_text('Synthetic fixture, MIT','utf8')
        make_font(self.root/'source.ttf','AB猫')
    def plan(self,text='A猫'):
        file=self.root/'plan.json';file.write_text(json.dumps(dict(text=text,fonts=[dict(source='source.ttf',license='LICENSE.txt',output='subset.woff2',family='Fixture Subset')])), 'utf8');return file
    def test_roundtrip_and_license(self):
        output=self.root/'output';result=module.prepare(self.plan(),output)
        self.assertEqual(result['missing'],'');self.assertEqual(set(TTFont(output/'subset.woff2').getBestCmap()),{ord('A'),ord('猫')})
        self.assertEqual((output/'subset.woff2.LICENSE.txt').read_bytes(),(self.root/'LICENSE.txt').read_bytes())
    def test_missing_characters_stop_before_writing(self):
        output=self.root/'missing'
        with self.assertRaisesRegex(ValueError,'does not cover'):module.prepare(self.plan('Z'),output)
        self.assertFalse(output.exists())
    def test_rejects_overwrite_and_escape(self):
        output=self.root/'existing';output.mkdir()
        with self.assertRaisesRegex(ValueError,'new directory'):module.prepare(self.plan(),output)
        plan=self.plan();data=json.loads(plan.read_text());data['fonts'][0]['source']='../escape.ttf';plan.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError,'escapes project'):module.prepare(plan,self.root/'escape')

if __name__=='__main__':unittest.main()
