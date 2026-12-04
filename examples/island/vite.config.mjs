import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {readFileSync} from 'node:fs';
const root=fileURLToPath(new URL('.',import.meta.url));
const repository=path.resolve(root,'../..');
export default defineConfig({
  root,base:'./',publicDir:false,cacheDir:path.join(repository,'work/vite-island'),
  resolve:{alias:{'@':path.join(root,'vendor/littlecity/src')}},
  plugins:[{
    name:'littlecity-discovery-paths',enforce:'pre',
    transform(code,id){if(id.replaceAll('\\','/').includes('/vendor/littlecity/'))return code.replaceAll("import.meta.glob('/src/","import.meta.glob('/vendor/littlecity/src/");},
    generateBundle(){for(const [name,file] of [['LittleCity','vendor/littlecity/LICENSE'],['Three','../../node_modules/three/LICENSE'],['Shenquan-Dahuanggou','../../LICENSE']])this.emitFile({type:'asset',fileName:'licenses/'+name+'.txt',source:readFileSync(path.resolve(root,file),'utf8')});}
  }],
  server:{port:4173,strictPort:true,fs:{allow:[repository]}},
  preview:{port:4174,strictPort:true},
  build:{outDir:path.join(repository,'dist/island'),emptyOutDir:true,target:'es2022',sourcemap:false}
});
