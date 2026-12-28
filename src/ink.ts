const library = `
  float noise(vec2 p){
    return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453);
  }
  float hash(vec3 p){
    return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453);
  }
  // Antialiased engraving line: 1 on the stroke, fading out when the strokes get denser than the pixels.
  float stroke(float coord, float width){
    float w = fwidth(coord);
    float line = 1.-smoothstep(width-w, width+w, abs(fract(coord)-.5));
    return line*(1.-smoothstep(.22,.5,w));
  }
  // Ink stipple in object space, used for stubble and the soft hairline.
  float stipple(vec3 p, float scale){
    vec3 cell = floor(p*scale);
    vec3 f = fract(p*scale)-.5;
    float jitter = hash(cell);
    float dot_ = 1.-smoothstep(.12, .3+.15*jitter, length(f.xy+vec2(jitter-.5, hash(cell+3.1)-.5)*.35));
    return dot_*(1.-smoothstep(.3,.7,fwidth(p.x*scale)+fwidth(p.y*scale)));
  }
  // Engraved shading: cross-hatching in the shadows, paper grain, ink outline and the blue palette.
  // wash is the tone laid over the drawing: at 0 only the outline and the hatching are on the paper.
  vec3 engrave(float value, vec3 at, float facing, float ink_weight, float wash){
    float shadow=1.-smoothstep(mix(.5,.34,wash),mix(.96,.74,wash),value);
    ink_weight=mix(2.4,ink_weight,wash);
    value=mix(1.03,value,wash);
    float hatch_a=stroke(dot(at,vec3(.57,.82,.05))*3.4+sin(at.z*.35)*.4,.13);
    float hatch_b=stroke(dot(at,vec3(-.62,.76,.2))*3.1,.11);
    value-=ink_weight*shadow*(.09*hatch_a+.08*smoothstep(.45,.8,shadow)*hatch_b);
    value+=(noise(gl_FragCoord.xy)-.5)*.045;
    value-=.32*(1.-smoothstep(.025,.31,facing));
    vec3 ink=vec3(.075,.176,.37);
    vec3 mid=vec3(.42,.567,.79);
    vec3 paper=vec3(1.,.998,.992);
    vec3 color=mix(ink,mid,clamp(value*1.85,0.,1.));
    return mix(color,paper,smoothstep(.46,1.05,value));
  }
`

export const vertex_shader = `
  attribute vec4 details;
  attribute vec3 shade;
  varying vec4 info;
  varying vec3 baked;
  varying vec3 surface;
  varying vec3 n;
  uniform float breath;
  // Centimetres added at the crown as a deep breath straightens the spine (negative before it).
  uniform float stretch;
  uniform float clock_time;
  uniform float still;
  uniform float stride;
  uniform float balance;
  uniform float blink;
  uniform float tilt;
  uniform float stature;
  // Skinfold: x of the fold axis, height of the grip, lift (cm), ridge width (cm).
  uniform vec4 fold;
  // Caliper jaws: height of the mark, gap (cm), bite (0 to 1).
  uniform vec4 jaw;
  // Gaze: yaw and pitch of the eyes in the head, then the turn and the nod of the head itself (radians).
  uniform vec4 gaze;
  // Centre of the eyeballs: |x|, y, z.
  uniform vec3 eye_centre;
  varying float rear;
  void main(){
    info=details;
    rear=1.-smoothstep(-.55,-.1,normal.z);
    baked=shade;
    surface=position;
    vec3 p=position;
    vec3 nrm=normal;
    // Each eyeball turns about its own centre, so the iris and the cornea move under the lids.
    if(details.x>.5 && details.x<1.5){
      vec3 c=vec3(sign(p.x)*eye_centre.x,eye_centre.yz);
      mat2 yaw=mat2(cos(gaze.x),-sin(gaze.x),sin(gaze.x),cos(gaze.x));
      mat2 tip=mat2(cos(gaze.y),-sin(gaze.y),sin(gaze.y),cos(gaze.y));
      vec3 q=p-c;
      q.xz=yaw*q.xz;
      q.yz=tip*q.yz;
      nrm.xz=yaw*nrm.xz;
      nrm.yz=tip*nrm.yz;
      p=c+q;
      surface=p;
    }
    float pivot=stature>170.?165.25:152.45;
    float t=clock_time;
    float h=p.y/stature;
    float eyes=pivot+.98;
    float face=smoothstep(.85,.92,h);
    float eyelid=length(vec2((abs(p.x)-3.)*.62,(p.y-eyes)*.9));
    if(details.x<2.5 && p.z>8. && eyelid<1.55){
      float near=1.-smoothstep(.72,1.55,eyelid);
      float close=blink*near;
      if(details.x<.5 || details.x>1.5){
        // The lids ride with the eyes: the upper one follows a glance down most, the lower one a little.
        float upper=smoothstep(eyes-.15,eyes+.3,p.y);
        p.y+=gaze.y*near*mix(.22,.78,upper);
        p.z+=.22*near*upper*max(-gaze.y,0.);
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
    p.y+=stretch*smoothstep(.42,1.,h);
    p.x+=.35*free_move*smoothstep(.1,.85,h);
    p.z+=arm*still*(.49*sin(t*1.12+sign(p.x))+.18*cycle)*smoothstep(.0,.35,.8-h);
    p.z+=.43*inhale*smoothstep(.66,.75,h)*(1.-smoothstep(.76,.83,h))*smoothstep(2.,9.,p.z)*(1.-arm);
    // Idle glances, plus the turn towards whatever the eyes follow, taken up by the neck.
    float turn=face*still*(.019*sin(t*.73)+.014*sin(t*1.87))+smoothstep(.8,.86,h)*gaze.z;
    mat2 glance=mat2(cos(turn),-sin(turn),sin(turn),cos(turn));
    p.xz=glance*p.xz;
    float pitch=(tilt+gaze.w+still*.009*sin(t*1.1))*smoothstep(pivot-13.,pivot-6.,p.y);
    mat2 bend=mat2(cos(pitch),-sin(pitch),sin(pitch),cos(pitch));
    p.yz=bend*(p.yz-vec2(pivot,3.))+vec2(pivot,3.);
    float torso=(1.-details.w)*smoothstep(91.,110.,p.y)*(1.-smoothstep(128.,142.,p.y));
    p.z+=breath*torso*smoothstep(1.,9.,p.z);
    vec2 fold_slope=vec2(0.);
    if(fold.z>0. && p.x<0. && details.w>.5){
      // Skin and fat lifted between thumb and index finger: a vertical ridge pulled off the muscle,
      // with the skin on either side drawn in towards it.
      float u=p.x-fold.x;
      float v=p.y-fold.y;
      float s2=fold.w*fold.w;
      float reach=v<0.?16.:5.5;
      float a=rear*exp(-v*v/reach);
      float lift=fold.z*a*exp(-u*u/s2);
      float squeeze=.55*a*exp(-u*u/(4.*s2))*min(1.,fold.z/2.2);
      // The jaws bite into the ridge at the mark.
      squeeze+=.28*jaw.z*a*exp(-pow((p.y-jaw.x)/.75,2.))*exp(-u*u/s2);
      p.x-=u*squeeze;
      p.z-=lift;
      fold_slope=vec2(2.*u/s2*lift/max(.3,1.-squeeze),2.*v/reach*lift);
    }
    float step_time=clamp(stride*1.6-((modelViewMatrix*vec4(position,1.)).x>0.?0.:.6),0.,1.);
    float plant=smoothstep(0.,1.,step_time);
    float walk=smoothstep(0.,1.,stride);
    float leg=(1.-smoothstep(.23,.54,h))*(1.-arm);
    float lift=sin(3.14159*step_time);
    p.y+=leg*(7.*lift-5.*(1.-plant))-(1.-leg)*(1.-walk)*5.;
    p.z+=leg*lift*5.*smoothstep(.06,.25,h);
    p.z+=arm*sign(p.x)*sin(stride*6.283)*3.;
    vec3 bent=nrm;
    bent.xy+=fold_slope;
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
  varying vec3 baked;
  uniform float stature;
  uniform vec4 fold;
  // Pencil cross at the midpoint: x, height, visibility.
  uniform vec4 mark;
  // Waist landmarks marked on the right flank: rib and crest heights, the z of the flank; and how much
  // of the rib, crest and midpoint marks is drawn.
  uniform vec4 flank;
  uniform vec4 flank_show;
  // Shadows of the examiner's left hand and of the caliper on the back of the arm: each a tapered
  // capsule from (x, y) to (z, w) with radius and darkness at both ends.
  uniform vec4 hand_shadow;
  uniform vec4 hand_soft;
  uniform vec4 tool_shadow;
  uniform vec4 tool_soft;
  // Share of the figure drawn so far, from the feet up: the outline and hatching go first, the tone after.
  uniform float drawn;
  varying float rear;
  ${library}
  float capsule(vec2 p, vec4 ends, vec4 soft){
    vec2 ab=ends.zw-ends.xy;
    float t=clamp(dot(p-ends.xy,ab)/max(dot(ab,ab),1e-4),0.,1.);
    float r=mix(soft.x,soft.y,t);
    return mix(soft.z,soft.w,t)*(1.-smoothstep(.2*r,r,length(p-ends.xy-ab*t)));
  }
  void main() {
    bool male = stature>170.;
    float wash = 1.;
    if(drawn<1.){
      // Each pencil stroke runs a little further or less than its neighbours.
      float ragged=5.*hash(vec3(floor(dot(surface,vec3(.57,.82,.05))*.9),1.,4.))+3.*hash(floor(surface*1.7));
      float age=drawn*(stature+62.)-surface.y-ragged;
      if(age<0.) discard;
      wash=smoothstep(8.,46.,age);
    }
    vec3 N = normalize(n);
    vec3 L = normalize(vec3(-.62,.82,.57));
    float facing = abs(N.z);
    float lit = dot(N,L);
    float ao = pow(clamp(baked.x,0.,1.), 1.35);
    float curve = baked.y;
    float wrap = (lit+.5)/1.5;
    float value = .7+.27*wrap-.17*pow(1.-facing,1.6);
    value *= mix(.62, 1., ao);
    // His skin is a shade darker and more strongly modelled, so the anatomy of the bare torso reads.
    if(male && info.x<.5) value += .16*(wrap-.62)-.03;
    float h = surface.y/stature;
    float d = info.y;
    // He is measured bare-chested, in shorts only: nothing is printed above the waistband.
    if(male && surface.y>stature*.585) d=min(d,-1.5);
    float x = abs(surface.x);
    float z = surface.z;
    float eye = male?166.24:153.43;
    float dy = surface.y-eye;
    if (!male && h>.72 && h<.87 && info.x<.5){
      float neck=(male?.79:.759)+.105*min(1.,pow(x/(stature*.058),2.));
      float width=(male?.09:.078)+.03*(1.-smoothstep(.706,.781,h));
      float rim=min(min(neck-h,.855-h),width-x/stature);
      d=mix(d,stature*rim,smoothstep(.72,.77,h));
    }
    float crease=smoothstep(.1,.55,length(fwidth(N)));
    float cheek=length(vec2((x-4.)*.59,(dy+2.3)*.84));
    // The side of the head turns away from the light, round the ears.
    float temple=.17*smoothstep(.7,.91,h)*smoothstep(5.8,7.6,x)*(1.-smoothstep(0.,4.,abs(dy)));
    if(info.x<.5){
      if(male && z>6.){
        // Areolae and nipples.
        float areola=length(vec2(x-10.,surface.y-129.2));
        value-=.075*(1.-smoothstep(.45,1.3,areola))+.07*(1.-smoothstep(.12,.42,areola));
      }
      if(flank_show.w>0. && surface.x<-4. && info.w<.5){
        float fz=abs(surface.z-flank.z);
        float dash=1.-smoothstep(.75,1.05,fz);
        float rib=flank_show.x*(1.-smoothstep(.05,.1,abs(surface.y-flank.x)));
        float crest=flank_show.y*(1.-smoothstep(.05,.1,abs(surface.y-flank.y)));
        float mid=flank_show.z*(1.-smoothstep(.06,.11,abs(surface.y-.5*(flank.x+flank.y))))*(1.-smoothstep(1.5,1.8,fz));
        float cross_=flank_show.z*(1.-smoothstep(.06,.11,fz))*(1.-smoothstep(.45,.6,abs(surface.y-.5*(flank.x+flank.y))));
        value-=.5*max(max(rib,crest)*dash,max(mid,cross_));
      }
      if(info.w>.5 && surface.x<0.){
        // Cosmetic pencil cross on the back of the arm.
        float mx=surface.x-mark.x;
        float my=surface.y-mark.y;
        float across=(1.-smoothstep(.045,.085,abs(my)))*(1.-smoothstep(.8,.95,abs(mx)));
        float down=(1.-smoothstep(.045,.085,abs(mx)))*(1.-smoothstep(.8,.95,abs(my)));
        value-=.45*mark.z*max(across,down)*rear;
        value-=max(capsule(surface.xy,hand_shadow,hand_soft),capsule(surface.xy,tool_shadow,tool_soft))*rear;
        // Shade in the valley at the foot of the fold.
        if(fold.z>0.){
          float u=surface.x-fold.x;
          float v=surface.y-fold.y;
          float valley=exp(-pow((abs(u)-1.3*fold.w)/(.5*fold.w),2.)-v*v/(v<0.?16.:5.5));
          value-=.15*valley*rear*min(1.,fold.z/2.2);
        }
      }
      // Eyebrows: a painted field for her, an analytic straight and heavier brow for him.
      float brow;
      if(male){
        float t=clamp((x-1.)/4.4,0.,1.);
        float centre=167.64+.4*sin(t*2.2)-.34*t*t*t;
        float half_=mix(.48,.09,t*t)+.035*sin(x*23.+surface.y*9.);
        float rel=surface.y-centre;
        // Rounded head of the brow, tapering tail.
        float head=half_-length(vec2(max(1.42-x,0.)*1.25,rel));
        float body_=min(half_-abs(rel),(5.55-x)*.55);
        float band=x<1.42?head:body_;
        brow=smoothstep(-.09,.13,band)*step(9.,z);
        // Hairs grow upwards at the head and lie flat towards the tail.
        float slope=mix(1.6,.18,smoothstep(0.,.6,t));
        float strand=(rel-(x-1.)*slope)*11.+sin(x*5.3)*.6;
        float hairs=stroke(strand,.22)*.6+stroke(strand*1.7+.3,.18)*.4;
        value-=(.36+.16*hairs)*brow;
      }else{
        brow=smoothstep(-.14,.06,info.z);
        value-=(.48+.07*sin(x*27.-dy*14.))*brow;
      }
      value+=.046*(1.-smoothstep(.3,1.9,cheek))*smoothstep(8.,10.,z);
      value-=temple;
      value-=.155*(1.-smoothstep(.0,3.,abs(dy+11.)))*smoothstep(3.,9.,z);
      // Lips: darker vermilion with a soft highlight on the lower lip.
      // Her mouth turns up a little at the corners.
      float mouth_y=dy+(male?7.1:6.6-.13*smoothstep(1.,2.3,x));
      float mouth=length(vec2(x*.45,mouth_y*1.28));
      float lips=(1.-smoothstep(.55,1.05,length(vec2(x/(male?2.15:2.2),mouth_y/(male?.62:.78)))))*smoothstep(11.,13.,z);
      value-=(male?.07:.12)*lips;
      value+=.06*lips*smoothstep(-.6,-.2,-mouth_y)*(1.-smoothstep(-.2,.15,mouth_y+.35))*smoothstep(.2,.8,lit);
      value-=.16*(1.-smoothstep(.3,1.25,mouth))*smoothstep(9.,11.,z)*(1.-smoothstep(.05,.25,abs(mouth_y)));
      float socket=length(vec2((x-3.)*.65,dy));
      value-=.125*(1.-smoothstep(.4,1.8,socket))*smoothstep(7.,10.,z);
      value-=.1*(1.-smoothstep(.05,.19,abs(d+.17)));
      value-=.11*smoothstep(.38,.49,h)*(1.-smoothstep(.49,.72,h))*(1.-smoothstep(0.,3.5,x));
      // Stubble: fine stipple plus a cool shadow wherever the baked beard mask reaches.
      // Nails: pale, glossy plates with a fine cuticle line.
      float nail=max(-baked.z,0.);
      if(nail>0.){
        float gloss=pow(max(dot(N,normalize(L+vec3(0.,0.,1.))),0.),18.);
        value=mix(value,.88+.1*gloss,smoothstep(.3,.75,nail));
        value-=.1*smoothstep(.1,.4,nail)*(1.-smoothstep(.4,.8,nail));
      }
      float beard=baked.z;
      if(beard>0.){
        float grain=stipple(surface,26.)*.7+stipple(surface+.37,17.)*.3;
        value-=beard*(.05+.11*grain);
      }
      if(d>-.1){
        float stripe=1.-smoothstep(.6575,.66,h)+smoothstep(.571,.574,h)*(1.-smoothstep(.59,.60,h));
        float cloth=.5+.2*wrap+.07*facing-.078*stripe;
        cloth*=mix(.7,1.,ao);
        float belt=abs((h-.556)*stature+.58*cos(x*.13));
        // The side seams follow her thigh as it narrows, down to the hem.
        float side=male?14.:14.-2.8*smoothstep(.52,.39,h);
        float seam=h<.59?min(belt,abs(x-abs(z)*.09-side)):abs((h-(male?.675:.699))*stature+.49*cos(x*.38));
        cloth-=.15*(1.-smoothstep(.02,.18,seam));
        cloth+=.085*(1.-smoothstep(.03,.19,abs(seam-.29)));
        // Topstitching: short dashes beside each seam.
        float dash=step(.45,fract((surface.x+surface.y+surface.z)*2.6));
        cloth-=.09*(1.-smoothstep(.03,.1,abs(seam-.45)))*dash;
        cloth+=.035*sin(3.*surface.y+sin(x*.43)*2.)*exp(-.62*seam);
        cloth-=.2*(1.-smoothstep(.02,.15,abs(d-.45)));
        cloth+=.09*(1.-smoothstep(.01,.22,abs(d-.72)));
        cloth-=.1*(1.-smoothstep(.01,.12,abs(d-1.6)));
        // Knit texture of the athletic fabric.
        float knit=stroke(surface.y*7.+sin(surface.x*7.)*.25,.18)*.5+stroke(dot(surface.xz,vec2(.7,.7))*7.,.15)*.3;
        cloth-=.035*knit;
        value=mix(value,cloth,smoothstep(-.1,.1,d));
      }
      value-=.085*crease;
      // Ink gathers in creases; convex edges catch a little light.
      value-=.13*smoothstep(.3,.85,curve)*(1.-.5*smoothstep(-.1,.1,d));
      value+=.04*smoothstep(.3,.9,-curve);
    }else if(info.x<1.5){
      vec2 iris_uv=info.yz-vec2(0.,.16);
      float r=length(iris_uv);
      float angle=atan(iris_uv.y,iris_uv.x);
      float fibers=.5+.5*sin(angle*42.+sin(angle*7.)*1.5+r*9.);
      float iris=1.-smoothstep(.52,.6,r);
      float pupil=1.-smoothstep(.22,.29,r);
      // The sclera sits in the shadow of the upper lid and greys towards the corners of the eye.
      float lid=smoothstep(.05,.7,dy);
      float corner=smoothstep(.55,1.3,abs(x-2.97));
      value=.94-.06*(1.-ao)-.2*lid-.1*corner;
      value-=iris*(.5+.1*fibers*smoothstep(.25,.5,r)-.08*smoothstep(.3,.5,r));
      value-=.12*iris*smoothstep(.44,.56,r);
      value-=pupil*.3;
      value+=.85*(1.-smoothstep(.03,.13,length(info.yz-vec2(-.17,.30))));
      value+=.3*(1.-smoothstep(.02,.07,length(info.yz-vec2(.16,-.02))));
    }else if(info.x<2.5){
      // Lashes: a heavy upper line, a light broken lower one. Lighter on him.
      float lower=1.-smoothstep(-.35,.05,dy);
      value=mix(male?.33:.23, .62, lower);
    }else if(info.x>4.5){
      // Short combed hair: fibres follow the sculpted locks.
      float lock=info.y;
      float edge=info.z;
      // At and below the hairline the shell gives way to the scalp underneath.
      if(edge<.006) discard;
      // One unit of lock is one clump; every frequency is a whole multiple, so the field has no seams.
      float fibres=lock*23.+sin(lock*6.2832+surface.y*.9)*.6;
      float fine=sin(fibres*6.2832)*exp(-.3*fwidth(fibres*6.2832));
      float clump=sin(lock*6.2832);
      vec3 H=normalize(L+vec3(0.,0.,1.));
      float sheen=pow(max(dot(N,H),0.),14.)*(.6+.4*sin(fibres*1.3));
      float tone=hash(vec3(floor(lock),.5,1.7))-.5;
      float hair_value=.3+.16*wrap+.05*fine+.05*clump+.2*sheen+.06*tone;
      hair_value*=mix(.6,1.,ao);
      // The hairline is a clipper fade, not a cut edge: towards the rim the shell takes the tone of the skin
      // under it, over a couple of centimetres round the ears and at the nape and quickly at the forehead.
      float round=atan(surface.x,surface.z-3.9);
      float sides=smoothstep(.9,1.5,abs(round));
      float skin=value+.16*(wrap-.62)-.03-.13*smoothstep(.3,.85,curve)+.04*smoothstep(.3,.9,-curve);
      skin-=temple+max(baked.z,0.)*(.05+.11*(stipple(surface,26.)*.7+stipple(surface+.37,17.)*.3));
      float cover=smoothstep(.006,mix(.26,.92,sides),edge);
      // Clipped hairs: short strokes, each column of them with its own start; they thin out with the fade.
      float column=floor(round*92.);
      float grain=hash(vec3(column,floor(surface.y*2.4+hash(vec3(column,2.,6.))*7.),3.));
      grain=mix(.5,grain,1.-smoothstep(.5,1.2,fwidth(round)*92.));
      float edging=4.*cover*(1.-cover);
      cover=clamp(cover+(grain-.5)*.42*edging,0.,1.);
      // A clean start: no tone at all where the shell ends.
      value=mix(skin,hair_value,cover*smoothstep(.006,.05,edge));
    }else{
      bool female=!male;
      float xx=surface.x/(female?7.85:8.1);
      float zz=(z-(female?3.:3.85))/(female?10.1:10.45);
      float path=atan(xx,(dy-.55)/11.4+.15-.42*zz);
      path+=.15*zz+.05*sin(4.*zz+2.*path);
      float lock=path*14.+zz;
      if(info.x>3.5){
        lock=6.*info.y+5.*info.z+sin(3.*info.y+2.*info.z);
        path=info.y+.72*info.z+.08*sin(lock);
      }
      float fibers=path*86.+sin(lock)*.74+sin(zz*6.+path*3.)*1.4;
      float fine=sin(fibers*2.5)*exp(-.16*fwidth(fibers*2.5));
      float strand=sin(fibers)*exp(-.12*fwidth(fibers));
      value=.357+.13*lit+.062*strand+.065*fine+.072*sin(lock)+.034*cos(2.7*lock);
      value+=.205*pow(max(dot(N,normalize(L+vec3(0.,0.,1.))),0.),10.);
      value*=mix(.65,1.,ao);
      if(info.x<3.5){
        value-=.078*(1.-smoothstep(.02,.1,info.z));
        value+=.14*(1.-smoothstep(.01,.036,abs(xx)))*smoothstep(.35,.77,zz);
      }
    }
    float ink_weight=info.x>2.5?.35:info.x<.5&&d<-.1?.7:1.;
    gl_FragColor=vec4(engrave(value,surface,facing,ink_weight,wash),1.);
  }
`

// The examiner's hands and coat sleeves: posed on the CPU, drawn in the same engraving style as the body.
export const prop_vertex = `
  attribute vec3 shade;
  attribute vec2 detail;
  attribute vec3 rest;
  attribute vec2 cloth;
  varying vec3 baked;
  varying vec2 joint;
  varying vec3 surface;
  varying vec3 n;
  varying vec2 fabric;
  void main(){
    baked=shade;
    joint=detail;
    surface=rest;
    fabric=cloth;
    n=normalMatrix*normal;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  }
`

export const prop_fragment = `
  varying vec3 baked;
  varying vec2 joint;
  varying vec3 surface;
  varying vec3 n;
  varying vec2 fabric;
  uniform float fade;
  ${library}
  void main(){
    vec3 N=normalize(n);
    if(!gl_FrontFacing) N=-N;
    vec3 L=normalize(vec3(-.62,.82,.57));
    float facing=abs(N.z);
    float lit=dot(N,L);
    float ao=pow(clamp(baked.x,0.,1.),1.35);
    float wrap=(lit+.5)/1.5;
    float value;
    float weight=.7;
    float alpha=1.;
    if(fabric.x>.5){
      // White coat sleeve: soft folds, a turned cuff with topstitching, left unfinished like a drawing.
      float along=fabric.y;
      float cloth=.84+.15*wrap+.05*facing;
      // Turning edges darken so the white cotton keeps its outline against the pale ground.
      cloth-=.24*pow(1.-facing,2.2);
      // Loose drape: slanted folds that bunch up just above the cuff.
      float drape=sin(along*.55+sin(surface.x*.8)*1.4)+.6*sin(along*1.3-surface.y*.9+surface.x*.5);
      cloth-=.045*drape*smoothstep(5.,9.,along);
      cloth-=.06*(1.-smoothstep(.0,1.4,abs(along-5.6)))*(.5+.5*sin(surface.x*2.1+surface.z*1.7));
      cloth-=.14*(1.-smoothstep(.04,.16,abs(along-4.1)));
      cloth-=.07*(1.-smoothstep(.02,.07,abs(along-.45)))*step(.5,fract(surface.x*1.7+surface.z*1.7));
      cloth-=.07*(1.-smoothstep(.02,.07,abs(along-3.7)))*step(.5,fract(surface.x*1.7+surface.z*1.7));
      if(!gl_FrontFacing) cloth-=.3;
      value=cloth*mix(.8,1.,ao);
      weight=.45;
      // Past fade the tone gives way to pencil strokes along the sleeve, each ending where it likes.
      // The far side of the tube is left out there, or it would show through the near one.
      if(!gl_FrontFacing && along>fade-2.) discard;
      float strand=atan(surface.z*1.25,surface.x)*8.5;
      float reach=fade+3.5+9.*hash(vec3(floor(strand),3.,7.));
      float pencil=stroke(strand,.2*(1.-smoothstep(reach-5.,reach,along)))*step(along,reach);
      float outline=(1.-smoothstep(.12,.4,facing))*(1.-smoothstep(fade+3.,fade+10.,along));
      float tone=1.-smoothstep(fade-1.5,fade+5.5,along);
      alpha=max(tone,.8*max(pencil,outline));
      if(!gl_FrontFacing) alpha*=1.-smoothstep(1.5,fade-2.,along);
      if(alpha<.02) discard;
      value=mix(value,.5,(1.-tone)*pencil);
    }else{
      value=.7+.27*wrap-.17*pow(1.-facing,1.6);
      value*=mix(.6,1.,ao);
      float curve=baked.y;
      value-=.12*smoothstep(.25,.85,curve);
      value+=.05*smoothstep(.3,.9,-curve);
      // Knuckle creases on the back of each finger joint.
      float near=1.-smoothstep(.12,.42,abs(joint.x));
      float lines=stroke(joint.x*6.5+sin(surface.x*9.)*.15,.11);
      value-=.13*near*lines*joint.y;
      // Nails: pale glossy plates with a lighter free edge.
      float nail=max(-baked.z,0.);
      if(nail>.2){
        float gloss=pow(max(dot(N,normalize(L+vec3(0.,0.,1.))),0.),16.);
        float blur=fwidth(nail)+.015;
        value=mix(value,.84+.14*gloss,smoothstep(.5-blur,.5+blur,nail));
        value-=.2*(1.-smoothstep(.02,.03+blur,abs(nail-.5)));
      }
    }
    gl_FragColor=vec4(engrave(value,surface,facing,weight,1.),alpha);
  }
`
