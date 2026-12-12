#define _CRT_SECURE_NO_WARNINGS
#include <algorithm>
#include <cmath>
#include <vector>
#include <cstdio>
#include <string>
#include <cstdlib>
#include <cstdint>
#include <omp.h>
using namespace std;
constexpr int W=1920,H=1080,C=W/2,N=W*H,L=N*3/2;
using U8=unsigned char;
constexpr int samples[]={38,60,182,207,267,322,443,590,721,766,868,1080,1375,1493,1769,2024,2115,2250};
struct Track{int area,x0,x1,y0,y1,x,y;} track[2280];
static inline float sat(float x){return min(1.f,max(0.f,x));}
static inline float s(float a,float b,float x){float t=sat((x-a)/(b-a));return t*t*(3.f-2.f*t);}
static inline U8 quant(float x){return U8(min(255,max(0,int(x+.5f))));}
float Y[256],light[256],warm[2][65536],du[2][65536],dv[2][65536],correction[2][256];
float power=1.f;
void tables(){
 for(int i=0;i<256;i++){
   // Leave the dark palette and text stable. Give the bright pastels headroom.
   Y[i]=i-(7.6f*s(78,226,i)-4.2f*s(240,256,i))*power;
   light[i]=s(112,210,i)*(1.f-.94f*s(248,255,i));
   correction[0][i]=light[i]*(9.f+1.8f*s(239,225,i));
   correction[1][i]=light[i]*(14.f+2.1f*s(248,237,i)-6.f*s(237,210,i));
 }
 for(int u=0;u<256;u++)for(int v=0;v<256;v++){
    int k=u*256+v;
    for(int intro=0;intro<2;intro++){
       float m=s(107,118,u)*s(177,164,v);
       // The key light in the portrait clips more of the red channel.
       m*=intro?s(129,133,v)*s(135,130,u):s(130,137,v)*s(129.5f,125.f,u);
       warm[intro][k]=m;
       du[intro][k]=intro?-3.3f*s(119,129,u):.05f;
       dv[intro][k]=intro?9.1f-5.6f*s(140,155,v):4.1f-1.8f*s(144,158,v);
    }
 }
}
struct Window {
 int n,kind,x0,x1,y0,y1;float cx,cy,rx,ry,fade;
 void init(int f){
   const auto t=track[f];n=f;kind=f<208;fade=1;
   if(f>=1410&&f<1759){x0=x1=y0=y1=0;fade=0;return;}
   cx=t.x;cy=540;rx=255;ry=660;
   if(f<208){
     float scale=f<=192?1.f:max(.216f,min(1.f,(t.x1-t.x0)/820.f));
     cx=f<=192?1443.f:t.x;cy=t.y0+275*scale;
     rx=230*scale+20;ry=282*scale+20;
   }else if(f>=762&&f<1099){cx=994;rx=276;}
   else if(f>=1099&&f<1410){cx=1450;rx=260;}
   else if(f>=1759&&f<=2060){cx=min(float(t.x),880.f);rx=214;}
   else if(f>2078){cx=398;rx=195;}
   else if(f>496&&f<662){rx=196;}
   x0=max(0,int(cx-rx*1.35f)/2-3);x1=min(C,int(cx+rx*1.35f)/2+3);
   y0=max(0,int(cy-ry*1.30f)/2-3);y1=min(H/2,int(cy+ry*1.30f)/2+3);
 }
};
struct Processor {
 vector<U8> src,dst;
 float mask[N/4],horizontal[N/4];
 Processor():src(L),dst(L){}
 void apply(int n){
  Window w;w.init(n);int mode=w.kind;
  auto y=src.data(),u=y+N,v=u+N/4;
  auto o=dst.data(),p=o+N,q=p+N/4;
  const int l=w.x0,r=w.x1,t=w.y0,b=w.y1;
  if(w.fade>0){
   for(int j=t;j<b;j++){
    float wy=s(1.30f,.90f,abs(2*j-w.cy)/w.ry);
    int d=j*C;
    for(int i=l;i<r;i++){
      int k=d+i,idx=u[k]*256+v[k];
      float m=warm[mode][idx];
      if(m>0){
         int h=j*2*W+2*i;
         int av=(y[h]+y[h+1]+y[h+W]+y[h+W+1]+2)>>2;
         m*=s(129,207,av)*s(254.5f,249.f,av)*s(1.34f,.9f,abs(2*i-w.cx)/w.rx)*wy;
      }
      mask[k]=m;
    }
    for(int i=l;i<r;i++){
       int k=d+i;
       horizontal[k]=i<=l+1||i+2>=r?mask[k]:(mask[k-2]+mask[k+2]+4*(mask[k-1]+mask[k+1])+6*mask[k])*(1.f/16);
    }
   }
  }
  for(int j=0;j<H/2;j++)for(int i=0;i<C;i++){
    int k=j*C+i,ix=2*(j*W+i),a=u[k],z=v[k];
    float cb=a-128.f,cr=z-128.f,m=0;
    if(i>=l&&i<r&&j>=t&&j<b){
      float sm=j<t+2||j+2>=b?horizontal[k]:(horizontal[k-2*C]+horizontal[k+2*C]+4*(horizontal[k-C]+horizontal[k+C])+6*horizontal[k])*.0625f;
      m=power*(.55f*mask[k]+.45f*sm);
      int idx=a*256+z;
      cb+=m*du[mode][idx];cr+=m*dv[mode][idx];
    }
    // Transform BT.601 full range to Rec.709 limited range without a second chroma resample.
    const float coeff=.11818787f*cb+.21268507f*cr;
    const float d1=128+(1.0186398f*cb+.11461795f*cr)*(224.f/255.f);
    const float d2=128+(.0750495f*cb+1.0253271f*cr)*(224.f/255.f);
    p[k]=quant(min(240.f,max(16.f,d1)));
    q[k]=quant(min(240.f,max(16.f,d2)));
    auto tone=[&](int h){
       int raw=y[h];
       float newY=Y[raw]-coeff;
       if(m>0)newY-=m*correction[mode][raw];
       o[h]=quant(16+(219.f/255.f)*min(255.f,max(0.f,newY)));
    };
    tone(ix);tone(ix+1);tone(ix+W);tone(ix+W+1);
  }
 }
};
int main(int argc,char **argv){
 bool full=argc>1&&string(argv[1])=="full";
 if(argc>2)power=float(atof(argv[2]));
 FILE* tf=fopen("track.csv","rb");char line[512];
 if(!tf)return 1;
 while(fgets(line,sizeof(line),tf)){
    int n;Track a;int ok=sscanf(line,"%d,%d,%d,%d,%d,%d,%d,%d",&n,&a.area,&a.x0,&a.x1,&a.y0,&a.y1,&a.x,&a.y);
    if(ok!=8||n<0||n>=2280)return 2;
    track[n]=a;
 }
 fclose(tf);tables();
 auto src=fopen(full?"pv05.yuv":"samples.yuv","rb");auto dest=fopen(full?"graded.yuv":"proof.yuv","wb");
 if(!src||!dest)return 3;
 const int count=full?2280:sizeof(samples)/sizeof(*samples),jobs=6;
 auto p=new Processor[jobs];
 for(int j=0;j<count;j+=jobs){
    int len=min(jobs,count-j);
    for(int k=0;k<len;k++)if(fread(p[k].src.data(),1,L,src)!=L)return 4;
    #pragma omp parallel for num_threads(6)
    for(int k=0;k<len;k++)p[k].apply(full?j+k:samples[j+k]);
    for(int k=0;k<len;k++)if(fwrite(p[k].dst.data(),1,L,dest)!=L)return 5;
    if(j%300==0&&full){printf("%d / %d\n",j,count);fflush(stdout);}
 }
 fclose(src);fclose(dest);delete[] p;return 0;
}
