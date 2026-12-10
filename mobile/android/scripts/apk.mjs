import {existsSync,readdirSync,writeFileSync,copyFileSync,mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
const tools=join(homedir(),'Library/Android/forma-tools');
const sdk=join(homedir(),'Library/Android/sdk');
const jdk=existsSync(tools)?readdirSync(tools).map(name=>join(tools,name,'Contents/Home')).find(path=>existsSync(join(path,'bin/java'))):undefined;
if(!jdk)throw Error('Java 21 non trovato in '+tools);
if(!existsSync(join(sdk,'platforms/android-36')))throw Error('SDK Android 36 non trovato');
writeFileSync('android/local.properties','sdk.dir='+sdk+'\n');
const env={...process.env,JAVA_HOME:jdk,ANDROID_HOME:sdk};
execFileSync(process.platform==='win32'?'npm.cmd':'npm',['run','sync'],{env,stdio:'inherit'});
execFileSync('./gradlew',['assembleDebug','--console=plain'],{cwd:resolve('android'),env,stdio:'inherit'});

mkdirSync('outputs',{recursive:true});
copyFileSync('android/app/build/outputs/apk/debug/app-debug.apk','outputs/Forma-Android.apk');
console.log('APK disponibile in mobile/android/outputs/Forma-Android.apk');
