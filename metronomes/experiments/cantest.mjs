// Why the cans are kinematic: Rapier friction contacts creep, and a board on two
// contact-driven cans ratchets away under one swinging pendulum (compare the rail
// rows with the cans rows). Run: node experiments/cantest.mjs
import RAPIER from '@dimforge/rapier2d-compat';
await RAPIER.init();
function run(label, {multibody=false, rate=960, iters=4, cans=false}={}){
  const w = new RAPIER.World({x:0,y:-981}); w.timestep=1/rate; w.integrationParameters.numSolverIterations=iters;
  const ground = w.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  w.createCollider(RAPIER.ColliderDesc.cuboid(500,5).setTranslation(0,-5).setFriction(1), ground);
  const R=3.3, by = cans ? 2*R+0.5 : 10;
  const board = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0,by).setCanSleep(false));
  w.createCollider(RAPIER.ColliderDesc.cuboid(10,0.5).setMass(128).setFriction(1).setCollisionGroups(cans?0xFFFFFFFF:0x00010000), board);
  if(cans){ for(const x of [-7,7]){ const b=w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x,R).setCanSleep(false)); w.createCollider(RAPIER.ColliderDesc.ball(R).setMassProperties(13,{x:0,y:0},13*R*R).setFriction(1),b);} }
  else w.createImpulseJoint(RAPIER.JointData.prismatic({x:0,y:by},{x:0,y:0},{x:1,y:0}), ground, board, true);
  const p = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0,by+3.7).setRotation(0.6).setCanSleep(false));
  const G=0x00010000;
  w.createCollider(RAPIER.ColliderDesc.ball(0.6).setTranslation(0,-2).setMass(20).setCollisionGroups(G),p);
  w.createCollider(RAPIER.ColliderDesc.cuboid(0.08,6.5).setTranslation(0,4.5).setMass(1).setCollisionGroups(G),p);
  w.createCollider(RAPIER.ColliderDesc.cuboid(0.7,0.45).setTranslation(0,4.6).setMass(3).setCollisionGroups(G),p);
  const jd = RAPIER.JointData.revolute({x:0,y:3.7},{x:0,y:0});
  multibody ? w.createMultibodyJoint(jd, board, p, true) : w.createImpulseJoint(jd, board, p, true);
  const out=[]; let maxth=0;
  for(let s=1;s<=rate*12;s++){ w.step(); maxth=Math.max(maxth,Math.abs(p.rotation()-board.rotation())); if(s%(rate*3)===0){ out.push(`x=${(board.translation().x*10).toFixed(2)}mm amp=${(maxth*57.3).toFixed(1)}`); maxth=0; } }
  console.log(label.padEnd(34), out.join(' | '));
}
run('rail + impulse joint');
run('rail + multibody joint', {multibody:true});
run('cans + impulse joint', {cans:true});
run('cans + multibody joint', {cans:true, multibody:true});
run('cans + impulse, iters 16', {cans:true, iters:16});
