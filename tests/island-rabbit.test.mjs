import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('rabbit diagonals preserve a complete silhouette across all coats and walking poses',()=>{
  const script=String.raw`
from PIL import Image
import json
from pathlib import Path
root=Path('examples/island/art/habitat-atlases')
meta=json.loads((root/'manifest.json').read_text('utf8'))
image=Image.open(root/meta['species']['rabbit']['file']).convert('RGBA')
tile=image.width//meta['columns'];checked=0
def area(coat,view,pose):
    slot=(coat*meta['views']+view)*meta['poses']+pose
    x,y=slot%meta['columns']*tile,slot//meta['columns']*tile
    return sum(value>107 for value in image.crop((x,y,x+tile,y+tile)).getchannel('A').get_flattened_data())
for coat in range(6):
    for pose in range(meta['poses']):
        for view,left,right in [(1,0,2),(3,2,4)]:
            expected=min(area(coat,left,pose),area(coat,right,pose))
            actual=area(coat,view,pose)
            assert actual>=expected*.65,(coat,view,pose,actual,expected)
            checked+=1
print(json.dumps({'checked':checked,'passed':True}))
`;
  const run=spawnSync(process.env.QA_PYTHON??'python',['-X','utf8','-c',script],{encoding:'utf8',windowsHide:true});
  assert.equal(run.status,0,run.stdout+run.stderr);
  assert.equal(JSON.parse(run.stdout).checked,84);
});
