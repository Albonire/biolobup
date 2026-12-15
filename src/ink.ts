export const vertex_shader = `
  attribute vec4 details;
  varying vec4 info;
  varying vec3 surface;
  varying vec3 n;
  uniform float breath;
  uniform float clock_time;
  uniform float still;
  uniform float stride;
  uniform float balance;
  uniform float blink;
  uniform float tilt;
  uniform float stature;
  uniform float pinch;
  uniform float arm_height;
  void main(){
    info=details;
    surface=position;
    vec3 p=position;
    float pivot=stature>170.?165.25:152.45;
    float t=clock_time;
    float h=p.y/stature;
    float eyes=pivot+.98;
    float face=smoothstep(.85,.92,h);
    float eyelid=length(vec2((abs(p.x)-3.)*.62,(p.y-eyes)*.9));
    if(details.x<2.5 && p.z>8. && eyelid<1.55){
      float close=blink*(1.-smoothstep(.72,1.55,eyelid));
      if(details.x<.5 || details.x>1.5){
        p.y=mix(p.y,eyes-.12,close);
        p.z+=.19*close;
      }else p.z-=.54*close;
    }
    float cycle=sin(1.47*t-.32*sin(1.47*t));
    float inhale=cycle*.5+.5;
    float free_move=still*(.66*sin(.81*t)+.34*sin(1.29*t));
    float shoulder=smoothstep(.65,.8,h)*(1.-smoothstep(.815,.90,h));
    float arm=details.w;
    p.y+=.32*inhale*max(shoulder,arm*still);
    p.x+=.35*free_move*smoothstep(.1,.85,h);
    p.z+=arm*still*(.49*sin(t*1.12+sign(p.x))+.18*cycle)*smoothstep(.0,.35,.8-h);
    p.z+=.43*inhale*smoothstep(.66,.75,h)*(1.-smoothstep(.76,.83,h))*smoothstep(2.,9.,p.z)*(1.-arm);
    float turn=face*still*(.019*sin(t*.73)+.014*sin(t*1.87));
    mat2 glance=mat2(cos(turn),-sin(turn),sin(turn),cos(turn));
    p.xz=glance*p.xz;
    float pitch=(tilt+still*.009*sin(t*1.1))*smoothstep(pivot-13.,pivot-6.,p.y);
    mat2 bend=mat2(cos(pitch),-sin(pitch),sin(pitch),cos(pitch));
    p.yz=bend*(p.yz-vec2(pivot,3.))+vec2(pivot,3.);
    float torso=(1.-details.w)*smoothstep(91.,110.,p.y)*(1.-smoothstep(128.,142.,p.y));
    p.z+=breath*torso*smoothstep(1.,9.,p.z);
    if(p.x<0. && details.w>.5){
      float dy=(p.y-arm_height-1.)/2.25;
      float dx=(p.x+(stature>170.?21.7:19.3))/1.15;
      p.z-=pinch*exp(-dy*dy-dx*dx)*smoothstep(2.,4.,-p.z);
    }
    float step_time=clamp(stride*1.6-((modelViewMatrix*vec4(position,1.)).x>0.?0.:.6),0.,1.);
    float plant=smoothstep(0.,1.,step_time);
    float walk=smoothstep(0.,1.,stride);
    float leg=(1.-smoothstep(.23,.54,h))*(1.-arm);
    float lift=sin(3.14159*step_time);
    p.y+=leg*(7.*lift-5.*(1.-plant))-(1.-leg)*(1.-walk)*5.;
    p.z+=leg*lift*5.*smoothstep(.06,.25,h);
    p.z+=arm*sign(p.x)*sin(stride*6.283)*3.;
    vec3 bent=normal;
    bent.xz=glance*bent.xz;
    bent.yz=bend*bent.yz;
    n=normalMatrix*bent;
    vec4 view=modelViewMatrix*vec4(p,1.);
    view.x-=36.*(1.-mix(walk,plant,leg));
    view.x+=balance*smoothstep(.05,.75,h);
    view.y-=(view.z+300.)*.09*(1.-smoothstep(0.,42.,p.y));
    gl_Position=projectionMatrix*view;
  }
`

export const fragment_shader = `
  varying vec4 info;
  varying vec3 surface;
  varying vec3 n;
  uniform float stature;
  uniform float pinch;
  uniform float arm_height;
  float noise(vec2 p){
    return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453);
  }
  void main() {
    vec3 N=normalize(n);
    vec3 L=normalize(vec3(-.62,.82,.57));
    float facing=abs(N.z);
    float lit=dot(N,L);
    float value=.875+.168*lit-.18*pow(1.-facing,1.6);
    float h=surface.y/stature;
    float d=info.y;
    float x=abs(surface.x);
    float z=surface.z;
    float eye=stature>170.?166.24:153.43;
    float dy=surface.y-eye;
    if (h>.72 && h<.87){
      float neck=(stature>170.?.79:.759)+.105*min(1.,pow(x/(stature*.058),2.));
      float width=(stature>170.?.09:.078)+.03*(1.-smoothstep(.706,.781,h));
      float rim=min(min(neck-h,.855-h),width-x/stature);
      d=mix(d,stature*rim,smoothstep(.72,.77,h));
    }
    float crease=smoothstep(.1,.55,length(fwidth(N)));
    float cheek=length(vec2((x-4.)*.59,(dy+2.3)*.84));
    if(info.x<.5){
      if(pinch>0. && info.w>.5 && surface.x<0. && z< -2.){
        float fold_x=surface.x+(stature>170.?21.7:19.3);
        float fold_y=surface.y-arm_height-1.;
        value+=.14*exp(-3.*fold_x*fold_x-.21*fold_y*fold_y);
        value-=.33*exp(-8.*pow(abs(abs(fold_x)-1.),2.)-.24*fold_y*fold_y);
      }
      float brow=smoothstep(-.14,.06,info.z);
      value-=(.48+.07*sin(x*27.-dy*14.))*brow;
      value+=.046*(1.-smoothstep(.3,1.9,cheek))*smoothstep(8.,10.,z);
      value-=.17*smoothstep(.7,.91,h)*smoothstep(5.8,7.6,x)*(1.-smoothstep(0.,4.,abs(dy)));
      value-=.155*(1.-smoothstep(.0,3.,abs(dy+11.)))*smoothstep(3.,9.,z);
      float mouth=length(vec2(x*.45,(dy+(stature>170.?7.1:6.6))*1.28));
      value-=.16*(1.-smoothstep(.3,1.25,mouth))*smoothstep(9.,11.,z);
      float socket=length(vec2((x-3.)*.65,dy));
      value-=.125*(1.-smoothstep(.4,1.8,socket))*smoothstep(7.,10.,z);
      value-=.1*(1.-smoothstep(.05,.19,abs(d+.17)));
      value-=.11*smoothstep(.38,.49,h)*(1.-smoothstep(.49,.72,h))*(1.-smoothstep(0.,3.5,x));
      if(d>-.1){
        float stripe=1.-smoothstep(.6575,.66,h)+smoothstep(.571,.574,h)*(1.-smoothstep(.59,.60,h));
        float cloth=.48+.185*lit+.07*facing-.078*stripe;
        float belt=abs((h-.556)*stature+.58*cos(x*.13));
        float seam=h<.59?min(belt,abs(x-abs(z)*.09-14.)):abs((h-(stature>170.?.675:.699))*stature+.49*cos(x*.38));
        cloth-=.15*(1.-smoothstep(.02,.18,seam));
        cloth+=.085*(1.-smoothstep(.03,.19,abs(seam-.29)));
        cloth-=.068*(1.-smoothstep(.04,.13,abs(seam-.45)))*step(.4,fract((surface.x+surface.y)*2.));
        cloth+=.035*sin(3.*surface.y+sin(x*.43)*2.)*exp(-.62*seam);
        cloth-=.2*(1.-smoothstep(.02,.15,abs(d-.45)));
        cloth+=.09*(1.-smoothstep(.01,.22,abs(d-.72)));
        cloth-=.1*(1.-smoothstep(.01,.12,abs(d-1.6)));
        value=mix(value,cloth,smoothstep(-.1,.1,d));
      }
      value-=.085*crease;
    }else if(info.x<1.5){
      float r=length(info.yz-vec2(0.,.16));
      value=.97-.65*(1.-smoothstep(.52,.61,r))-.24*(1.-smoothstep(.24,.33,r));
      value+=.8*(1.-smoothstep(.03,.145,length(info.yz-vec2(-.17,.30))));
    }else if(info.x<2.5){
      value=.245;
    }else{
      bool female=stature<170.;
      float xx=surface.x/(female?7.85:8.1);
      float zz=(z-(female?3.:3.85))/(female?10.1:10.45);
      float path=atan(xx,(dy-.55)/11.4+.15-.42*zz);
      path+=.15*zz+.05*sin(4.*zz+2.*path);
      float lock=path*14.+zz;
      if(!female && zz>0.){
        float wave=xx+.35*zz+.15*(dy-.55)/11.4;
        path=mix(path,wave,smoothstep(.0,.35,zz));
        lock=mix(lock,16.*wave+1.57,smoothstep(.0,.34,zz));
      }
      if(info.x>3.5){
        lock=6.*info.y+5.*info.z+sin(3.*info.y+2.*info.z);
        path=info.y+.72*info.z+.08*sin(lock);
      }
      float fibers=path*86.+sin(lock)*.74+sin(zz*6.+path*3.)*1.4;
      float fine=sin(fibers*2.5)*exp(-.16*fwidth(fibers*2.5));
      float strand=sin(fibers)*exp(-.12*fwidth(fibers));
      value=.357+.13*lit+.062*strand+.065*fine+.072*sin(lock)+.034*cos(2.7*lock);
      value+=.205*pow(max(dot(N,normalize(L+vec3(0.,0.,1.))),0.),10.);
      if(info.x<3.5){
        value-=.078*(1.-smoothstep(.02,.1,info.z));
        value+=.14*(1.-smoothstep(.01,.036,abs(xx)))*smoothstep(.35,.77,zz);
      }
    }
    float shade=1.-smoothstep(.5,.93,value);
    vec2 p=gl_FragCoord.xy;
    float pencil=surface.y*9.+surface.x*6.3+surface.z*4.7+sin(surface.y*.53);
    float graphite=sin(pencil)*exp(-.18*fwidth(pencil));
    value+=shade*(graphite*(info.x>2.5?.008:.044)+sin(p.x*.94-p.y*1.03)*.018);
    value+=(noise(p)-.5)*.056;
    value-=.32*(1.-smoothstep(.025,.31,facing));
    vec3 ink=vec3(.075,.176,.37);
    vec3 mid=vec3(.42,.567,.79);
    vec3 paper=vec3(1.,.998,.992);
    vec3 color=mix(ink,mid,clamp(value*1.85,0.,1.));
    color=mix(color,paper,smoothstep(.46,1.05,value));
    gl_FragColor=vec4(color,1.);
  }
`
