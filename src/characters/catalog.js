import CAT_FRONT from '../../assets/images/cat-front.png';
import CAT_BACK from '../../assets/images/cat-back.png';
// the fly's sheets: same layout as the cat's. rows: hover, fly, zoom, sit, crawl
import FLY_FRONT from '../../assets/images/fly-front.png';
import FLY_BACK from '../../assets/images/fly-back.png';
// playable characters, used by the game and by the menu's shop and inventory. Sheet rows are always in the order: idle, walk, sprint, crouch idle, crouch walk.
// speed multiplies every movement speed. stam = size of the stamina bar. flies = floats while standing and is never slowed by water; its wings buzz faintly in the air (a little louder when sprinting) with no footsteps, splashes or sprinting noise the creature can hear, but it steps and splashes like anyone else once it has landed (crouched).
export const CHARS=[
  {id:'cat',name:'cat',price:0,desc:'the original',art:CAT_FRONT,back:CAT_BACK,frameMs:[150,110,65,170,140],speed:1,flies:false,stam:200},
  {id:'fly',name:'fly',price:100,desc:'a little faster, and flies without footstep noise',art:FLY_FRONT,back:FLY_BACK,frameMs:[100,70,45,130,100],speed:1.15,flies:true,stam:150}
];
export const charById=id=>CHARS.find(c=>c.id===id)||CHARS[0];
