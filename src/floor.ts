import * as three from 'three'

// The turntable the subject stands on. It lies flat under a camera that looks straight ahead, so it is
// drawn as an ellipse in the picture plane, behind everything else. Its graduated rim turns with the body:
// a line every 5 degrees, a longer one every 45, and a solid arc of the rim at the subject's front.
const tilt = 0.17

const vertex = `
  varying vec2 at;
  uniform float level;
  uniform float radius;
  void main(){
    at=position.xy*vec2(1.3,1.7);
    vec3 p=vec3(at.x*radius,level+at.y*radius*${tilt.toFixed(3)},-120.);
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  }
`

const fragment = `
  varying vec2 at;
  uniform float turn;
  uniform float radius;
  // How far round the graduation has been engraved (0 to 1).
  uniform float intro;
  // Shadows on the plate, in centimetres: the feet (x, darkness) and the instrument (x, half width, depth, darkness).
  uniform vec2 feet;
  uniform vec4 device;
  float line(float d, float w){float a=fwidth(d);return 1.-smoothstep(w-a,w+a,abs(d));}
  float edge(float d){float a=fwidth(d);return 1.-smoothstep(-a,a,d);}
  float blob(vec2 p, vec2 size){return exp(-dot(p/size,p/size));}
  void main(){
    float r=length(at);
    float plate=edge(r-1.);
    // The side of the plate, seen below its front edge.
    float side=edge(length(at+vec2(0.,.115))-1.)*(1.-plate);
    vec3 paper=vec3(.985,.992,1.);
    vec3 ink=vec3(.16,.33,.62);
    // Tone of the plate: paper at the rim, a pale blue wash towards the middle.
    vec3 color=mix(vec3(.80,.875,.965),paper,smoothstep(.1,.93,r));
    // Light from the upper left, as on the figure.
    color+=.035*dot(at,vec2(-.62,.6));
    // Body frame: x to its left, y towards its front.
    float c=cos(turn), s=sin(turn);
    vec2 floor_=vec2(at.x,-at.y);
    vec2 own=vec2(floor_.x*c-floor_.y*s,floor_.x*s+floor_.y*c);
    float around=atan(own.x,own.y)/6.283185;
    float drawn=step(abs(around)*2.,intro);
    float fine=abs(fract(around*72.+.5)-.5)/72.*6.283185*r;
    float wide=abs(fract(around*8.+.5)-.5)/8.*6.283185*r;
    float aa=fwidth(r)*.7+.0012;
    float ring=smoothstep(.885,.89,r)*(1.-smoothstep(.93,.935,r));
    float long_=smoothstep(.845,.85,r)*(1.-smoothstep(.93,.935,r));
    float ticks=max((1.-smoothstep(.0018,.0018+aa,fine))*ring*.55,(1.-smoothstep(.0042,.0042+aa,wide))*long_*.9);
    // The front: a solid stretch of the rim, which reads the same from every side.
    float front=line(r-.9,.026)*edge((abs(around)-.026)*6.283185*r);
    float marks=max(ticks*drawn,front*intro*1.25);
    marks=max(marks,.38*line(r-.945,.0016));
    marks=max(marks,.3*line(r-.62,.0014));
    color=mix(color,ink,marks*.62);
    // Feet: two soft shadows that turn with the body and lean away from the light.
    vec2 cm=own*radius-vec2(feet.x*c,feet.x*s);
    vec2 shade=vec2(floor_.x*radius-feet.x,floor_.y*radius);
    float under=max(blob(cm-vec2(6.5,4.),vec2(5.5,12.)),blob(cm-vec2(-6.5,4.),vec2(5.5,12.)));
    float thrown=blob(shade-vec2(9.,-3.),vec2(20.,17.));
    float dark=feet.y*(.42*under+.2*thrown);
    vec2 box=vec2(floor_.x*radius-device.x-3.,floor_.y*radius);
    dark=max(dark,device.w*blob(vec2(max(abs(box.x)-device.y,0.),max(abs(box.y)-device.z,0.)),vec2(8.,9.)));
    // Hatched like the rest of the drawing.
    float hatch=.5+.5*sin((at.x*.8+at.y*.55)*radius*2.6);
    float soft=1.-smoothstep(.6,1.6,fwidth((at.x*.8+at.y*.55)*radius*2.6));
    color=mix(color,vec3(.20,.33,.57),dark*mix(1.,.82+.36*hatch,soft*.6));
    vec3 wall=mix(vec3(.62,.735,.9),vec3(.82,.89,.975),smoothstep(-.9,.3,-at.x));
    float alpha=max(plate,side);
    // A halo of shade on the ground around the plate.
    float ground=.2*exp(-pow(max(length(vec2(at.x,(at.y+.2)*.82))-.92,0.)/.11,2.))*(1.-alpha);
    color=mix(wall,color,plate);
    gl_FragColor=vec4(color*alpha+vec3(.35,.47,.68)*ground,alpha+ground);
  }
`

export function turntable() {
  const uniforms = {
    level: { value: 0 },
    radius: { value: 47 },
    turn: { value: 0 },
    intro: { value: 0 },
    feet: { value: new three.Vector2(0, 1) },
    device: { value: new three.Vector4(0, 0, 0, 0) },
  }
  // Drawn first, straight onto the cleared canvas, with its colour already multiplied by its alpha.
  const material = new three.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms,
    depthTest: false,
    depthWrite: false,
  })
  const mesh = new three.Mesh(new three.PlaneGeometry(2, 2), material)
  mesh.renderOrder = -10
  mesh.frustumCulled = false
  mesh.raycast = () => {}
  return { mesh, uniforms }
}
