const twgl = require('twgl.js');
const TextWrapper = require('./util/text-wrapper');
const CanvasMeasurementProvider = require('./util/canvas-measurement-provider');
const Skin = require('./Skin');
const MarkdownParser = require('./util/markdown-parser');

// 添加一个全局变量来跟踪活动的TextBubbleSkin实例及其对应的drawableID
let activeBubbles = new Map(); // drawableID -> TextBubbleSkin实例

const BubbleStyle = {
    MAX_LINE_WIDTH: 150,  // 从250减少到150，适应竖屏宽度
    MIN_WIDTH: 30,
    STROKE_WIDTH: 1.5,
    PADDING: 4,
    CORNER_RADIUS: 6,
    TAIL_HEIGHT: 6,
    
    FONT: 'Helvetica',
    FONT_SIZE: 13,        // 从15减少到13，让文字更紧凑
    FONT_HEIGHT_RATIO: 0.9,
    LINE_HEIGHT: 24,      // 从28减少到24，让行间距更紧凑

    COLORS: {
        BUBBLE_FILL: 'white',
        BUBBLE_STROKE: 'rgba(0, 0, 0, 0.6)',
        TEXT_FILL: '#333333'
    },
    MAX_LINES: 8,
    MAX_HEIGHT: 200,      // 从150增加到280，利用竖屏的高度优势
    MAX_WIDTH: 190,       // 从300减少到190，适应竖屏宽度
    ELLIPSIS: '......',
    Z_INDEX: -1,
    
    // 滚动条样式
    SCROLLBAR: {
        WIDTH: 4,
        COLOR: 'rgba(0, 0, 0, 0.2)',
        HOVER_COLOR: 'rgba(0, 0, 0, 0.4)',
        ACTIVE_COLOR: 'rgba(0, 0, 0, 0.6)',
        MARGIN: 1
    }
};

class TextBubbleSkin extends Skin {
    /**
     * Create a new text bubble skin.
     * @param {!int} id - The ID for this Skin.
     * @param {!RenderWebGL} renderer - The renderer which will use this skin.
     * @constructor
     * @extends Skin
     */
    constructor (id, renderer) {
        super(id);

        /** @type {RenderWebGL} */
        this._renderer = renderer;

        /** @type {HTMLCanvasElement} */
        this._canvas = document.createElement('canvas');

        /** @type {Array<number>} */
        this._size = [0, 0];

        /** @type {number} */
        this._renderedScale = 0;

        /** @type {Array<string>} */
        this._lines = [];

        /** @type {object} */
        this._textAreaSize = {width: 0, height: 0};

        /** @type {string} */
        this._bubbleType = '';

        /** @type {boolean} */
        this._pointsLeft = false;

        /** @type {boolean} */
        this._textDirty = true;

        /** @type {boolean} */
        this._textureDirty = true;
        
        // 滚动相关属性
        this._scrollY = 0;
        this._totalTextHeight = 0;
        this._visibleHeight = 0;
        this._scrollbarVisible = false;
        this._scrollbarHover = false;
        this._scrollbarActive = false;
        this._lastMouseY = 0;
        this._currentDrawableId = null; // 存储当前使用此皮肤的drawableID

        // 调试标志
        this._debugScrollArea = false; // 设置为 false 以关闭滚动区域显示

        this.measurementProvider = new CanvasMeasurementProvider(this._canvas.getContext('2d'));
        this.textWrapper = new TextWrapper(this.measurementProvider);

        this._restyleCanvas();
        
        // 添加鼠标滚轮事件监听
        this._setupMouseEvents();
    }
    
    /**
     * 记录当前使用此皮肤的drawableID
     * @param {number} drawableID - 使用此皮肤的drawableID
     */
    registerDrawable(drawableID) {
        this._currentDrawableId = drawableID;
        activeBubbles.set(drawableID, this);
        console.log(`TextBubbleSkin: 注册Drawable ID ${drawableID} 到皮肤 ${this.id}`);
    }
    
    /**
     * 设置鼠标事件监听
     * @private
     */
    _setupMouseEvents() {
        // 由于这是渲染器内部的组件，我们不能直接访问DOM
        // 而是需要通过全局事件监听，并在事件处理中判断是否与气泡交互
        
        // 使用全局事件对象
        if (typeof window !== 'undefined') {
            // 使用捕获阶段以确保我们能先处理事件
            window.addEventListener('wheel', TextBubbleSkin._handleWheelGlobal, { capture: true });
            window.addEventListener('mousemove', this._handleMouseMove.bind(this), { capture: true });
            window.addEventListener('mousedown', this._handleMouseDown.bind(this), { capture: true });
            window.addEventListener('mouseup', this._handleMouseUp.bind(this));
            
            // 记录已绑定事件，以便后续清理
            this._boundEvents = {
                wheel: TextBubbleSkin._handleWheelGlobal,
                mousemove: this._handleMouseMove.bind(this),
                mousedown: this._handleMouseDown.bind(this),
                mouseup: this._handleMouseUp.bind(this)
            };
            
            console.log('TextBubbleSkin: 事件监听器已设置');
        }
    }
    
    /**
     * 全局滚轮事件处理器 - 静态方法，处理所有TextBubbleSkin实例的滚轮事件
     * @param {WheelEvent} e 滚轮事件
     * @private
     */
    static _handleWheelGlobal(e) {
        // 检查是否有活动的气泡
        if (activeBubbles.size === 0) return false;
        
        // 获取第一个活动气泡的renderer（所有气泡共享同一个renderer）
        const firstBubble = activeBubbles.values().next().value;
        if (!firstBubble || !firstBubble._renderer) return false;
        
        const renderer = firstBubble._renderer;
        const canvas = renderer.canvas;
        if (!canvas) return false;
        
        // 获取Canvas的边界和尺寸
        const canvasBounds = canvas.getBoundingClientRect();
        
        // 将鼠标的客户端坐标转换为Canvas内的坐标
        const mouseCanvasX = e.clientX - canvasBounds.left;
        const mouseCanvasY = e.clientY - canvasBounds.top;
        
        // 使用renderer的pick方法来确定鼠标下方的drawable
        const centerX = mouseCanvasX;
        const centerY = mouseCanvasY;
        
        // 使用pick方法检测鼠标下方的drawable
        const drawableID = renderer.pick(centerX, centerY);
        
        // 检查是否找到了drawable，以及它是否使用了TextBubbleSkin
        if (drawableID && activeBubbles.has(drawableID)) {
            // 获取对应的TextBubbleSkin实例
            const bubbleSkin = activeBubbles.get(drawableID);
            
            // 检查是否需要滚动
            if (bubbleSkin._scrollbarVisible) {
                e.preventDefault();
                
                const delta = e.deltaY > 0 ? 20 : -20;
                bubbleSkin._updateScroll(bubbleSkin._scrollY + delta);
                
                bubbleSkin._textureDirty = true;
                bubbleSkin.emit(Skin.Events.WasAltered);
                
                console.log(`TextBubbleSkin: 滚动事件处理，Drawable ID ${drawableID}，新滚动位置:`, bubbleSkin._scrollY);
                return true;
            }
        }
        
        return false;
    }
    
    /**
     * 处理鼠标滚轮事件 - 实例方法，用于处理特定实例的滚轮事件
     * @param {WheelEvent} e 滚轮事件
     * @private
     */
    _handleWheel(e) {
        // 检查是否有需要滚动的内容
        if (!this._scrollbarVisible || !this._currentDrawableId) return false;
        
        const canvas = this._renderer.canvas;
        if (!canvas) return false;
        
        // 获取Canvas的边界和尺寸
        const canvasBounds = canvas.getBoundingClientRect();
        
        // 将鼠标的客户端坐标转换为Canvas内的坐标
        const mouseCanvasX = e.clientX - canvasBounds.left;
        const mouseCanvasY = e.clientY - canvasBounds.top;

        try {
            // 尝试获取气泡的屏幕空间边界
            // 注意：这个方法可能会抛出异常，如果drawableID无效
            const drawableScreenBounds = this._renderer.extractDrawableScreenSpace(this._currentDrawableId);
            
            if (drawableScreenBounds) {
                // 检查鼠标是否在气泡的边界内
                const isInBubble = 
                    mouseCanvasX >= drawableScreenBounds.x &&
                    mouseCanvasX <= drawableScreenBounds.x + drawableScreenBounds.width &&
                    mouseCanvasY >= drawableScreenBounds.y &&
                    mouseCanvasY <= drawableScreenBounds.y + drawableScreenBounds.height;
                
                if (isInBubble) {
                    e.preventDefault();
                    
                    const delta = e.deltaY > 0 ? 20 : -20;
                    this._updateScroll(this._scrollY + delta);
                    
                    this._textureDirty = true;
                    this.emit(Skin.Events.WasAltered);
                    
                    console.log('TextBubbleSkin: 滚动事件处理，新滚动位置:', this._scrollY);
                    return true;
                }
            }
        } catch (error) {
            console.error('TextBubbleSkin: 获取drawable边界失败:', error);
        }
        
        // 如果无法获取精确边界，使用默认的中心位置检测
        // 注意：这是一个后备方案，不应该成为主要的检测逻辑
        const drawableBounds = {
            x: (canvasBounds.width - this._size[0] * this._renderedScale) / 2, 
            y: (canvasBounds.height - this._size[1] * this._renderedScale) / 2,
            width: this._size[0] * this._renderedScale,
            height: this._size[1] * this._renderedScale
        };

        // 检查鼠标是否在气泡的边界内
        const isInBubble = 
            mouseCanvasX >= drawableBounds.x &&
            mouseCanvasX <= drawableBounds.x + drawableBounds.width &&
            mouseCanvasY >= drawableBounds.y &&
            mouseCanvasY <= drawableBounds.y + drawableBounds.height;

        if (isInBubble) {
            e.preventDefault();
            
            const delta = e.deltaY > 0 ? 20 : -20;
            this._updateScroll(this._scrollY + delta);
            
            this._textureDirty = true;
            this.emit(Skin.Events.WasAltered);
            
            console.log('TextBubbleSkin: 滚动事件处理（后备方案），新滚动位置:', this._scrollY);
            return true;
        }
        
        return false;
    }

    /**
     * 处理鼠标移动事件
     * @param {MouseEvent} e 鼠标事件
     * @private
     */
    _handleMouseMove(e) {
        // 如果没有滚动条，不需要处理
        if (!this._scrollbarVisible) return false;
        
        const canvas = this._renderer.canvas;
        if (!canvas) return false;
        
        const canvasBounds = canvas.getBoundingClientRect();
        const canvasX = e.clientX - canvasBounds.left;
        const canvasY = e.clientY - canvasBounds.top;
        
        // 检查是否正在拖动滚动条
        if (this._scrollbarActive) {
            const deltaY = e.clientY - this._lastMouseY;
            this._lastMouseY = e.clientY;
            
            // 计算滚动比例和最大滚动位置
            const maxScroll = Math.max(1, this._totalTextHeight - this._visibleHeight);
            const scrollbarHeight = this._visibleHeight - BubbleStyle.PADDING * 2;
            const thumbHeight = Math.max(20, scrollbarHeight * (this._visibleHeight / this._totalTextHeight));
            const availableTrackHeight = scrollbarHeight - thumbHeight;
            
            // 计算滚动增量
            const scrollRatio = deltaY / availableTrackHeight;
            const scrollDelta = scrollRatio * maxScroll;
            
            this._updateScroll(this._scrollY + scrollDelta);
            
            // 标记纹理需要重绘
            this._textureDirty = true;
            this.emit(Skin.Events.WasAltered);
            
            console.log('TextBubbleSkin: 滚动条拖动，新滚动位置:', this._scrollY);
            e.preventDefault();
            e.stopPropagation();
            return true;
        }
        
        // 检查鼠标是否悬停在滚动条上，更新悬停状态
        try {
            if (this._currentDrawableId) {
                const drawableScreenBounds = this._renderer.extractDrawableScreenSpace(this._currentDrawableId);
                if (drawableScreenBounds) {
                    // 计算滚动条在屏幕上的位置
                    const scrollbarX = drawableScreenBounds.x + drawableScreenBounds.width - 
                        (BubbleStyle.SCROLLBAR.WIDTH + BubbleStyle.SCROLLBAR.MARGIN) * this._renderedScale;
                    const scrollbarWidth = BubbleStyle.SCROLLBAR.WIDTH * this._renderedScale;
                    
                    // 检查鼠标是否在滚动条上
                    const isOverScrollbar = 
                        canvasX >= scrollbarX && 
                        canvasX <= scrollbarX + scrollbarWidth &&
                        canvasY >= drawableScreenBounds.y + BubbleStyle.PADDING * this._renderedScale &&
                        canvasY <= drawableScreenBounds.y + drawableScreenBounds.height - BubbleStyle.PADDING * this._renderedScale;
                    
                    if (isOverScrollbar !== this._scrollbarHover) {
                        this._scrollbarHover = isOverScrollbar;
                        this._textureDirty = true;
                        this.emit(Skin.Events.WasAltered);
                    }
                }
            }
        } catch (error) {
            // 忽略错误
        }
        
        return false;
    }
    
    /**
     * 处理鼠标按下事件
     * @param {MouseEvent} e 鼠标事件
     * @private
     */
    _handleMouseDown(e) {
        // 如果没有滚动条，不需要处理
        if (!this._scrollbarVisible || !this._currentDrawableId) return false;
        
        const canvas = this._renderer.canvas;
        if (!canvas) return false;
        
        const canvasBounds = canvas.getBoundingClientRect();
        const canvasX = e.clientX - canvasBounds.left;
        const canvasY = e.clientY - canvasBounds.top;
        
        try {
            // 尝试获取气泡的屏幕空间边界
            const drawableScreenBounds = this._renderer.extractDrawableScreenSpace(this._currentDrawableId);
            
            if (drawableScreenBounds) {
                // 计算滚动条在屏幕上的位置
                const scrollbarX = drawableScreenBounds.x + drawableScreenBounds.width - 
                    (BubbleStyle.SCROLLBAR.WIDTH + BubbleStyle.SCROLLBAR.MARGIN) * this._renderedScale;
                const scrollbarWidth = BubbleStyle.SCROLLBAR.WIDTH * this._renderedScale;
                
                // 检查点击是否在滚动条区域
                const isInScrollbar = 
                    canvasX >= scrollbarX && 
                    canvasX <= scrollbarX + scrollbarWidth &&
                    canvasY >= drawableScreenBounds.y + BubbleStyle.PADDING * this._renderedScale &&
                    canvasY <= drawableScreenBounds.y + drawableScreenBounds.height - BubbleStyle.PADDING * this._renderedScale;
                
                if (isInScrollbar) {
                    this._scrollbarActive = true;
                    this._lastMouseY = e.clientY;
                    
                    console.log('TextBubbleSkin: 滚动条激活');
                    e.preventDefault();
                    e.stopPropagation();
                    
                    // 计算点击位置相对于滚动条的位置，并直接滚动到对应位置
                    const scrollbarTop = drawableScreenBounds.y + BubbleStyle.PADDING * this._renderedScale;
                    const scrollbarBottom = drawableScreenBounds.y + drawableScreenBounds.height - BubbleStyle.PADDING * this._renderedScale;
                    const scrollbarHeight = scrollbarBottom - scrollbarTop;
                    
                    const maxScroll = Math.max(1, this._totalTextHeight - this._visibleHeight);
                    const thumbHeight = Math.max(20, scrollbarHeight * (this._visibleHeight / this._totalTextHeight));
                    const availableTrackHeight = scrollbarHeight - thumbHeight;
                    
                    // 计算点击位置在滚动条中的相对位置
                    const clickPositionInScrollbar = (canvasY - scrollbarTop) / scrollbarHeight;
                    
                    // 根据点击位置计算新的滚动位置
                    const newScrollY = maxScroll * clickPositionInScrollbar;
                    
                    this._updateScroll(newScrollY);
                    this._textureDirty = true;
                    this.emit(Skin.Events.WasAltered);
                    
                    return true;
                }
            }
        } catch (error) {
            console.error('TextBubbleSkin: 获取drawable边界失败:', error);
        }
        
        return false;
    }
    
    /**
     * 处理鼠标抬起事件
     * @param {MouseEvent} e 鼠标事件
     * @private
     */
    _handleMouseUp(e) {
        if (this._scrollbarActive) {
            this._scrollbarActive = false;
            this._textureDirty = true;
            this.emit(Skin.Events.WasAltered);
            
            e.preventDefault();
            e.stopPropagation();
            return true;
        }
        return false;
    }
    
    /**
     * 检查鼠标是否在气泡内
     * @param {number} clientX 鼠标X坐标
     * @param {number} clientY 鼠标Y坐标
     * @return {boolean} 是否在气泡内
     * @private
     */
    _isMouseOverBubble(clientX, clientY) {
        // 获取舞台元素和坐标
        const stageElement = document.querySelector('.stage-canvas-wrapper');
        if (!stageElement) return false;
        
        const stageBounds = stageElement.getBoundingClientRect();
        
        // 转换为舞台坐标
        const stageX = clientX - stageBounds.left;
        const stageY = clientY - stageBounds.top;
        
        // 获取当前绘制的气泡位置和大小
        // 注意：这是一个简化的检测，实际应该考虑舞台缩放和气泡的实际位置
        // 这里假设气泡在舞台中央附近
        const bubbleX = stageBounds.width / 2 - this._size[0] / 2;
        const bubbleY = stageBounds.height / 2 - this._size[1] / 2;
        
        return (
            stageX >= bubbleX &&
            stageX <= bubbleX + this._size[0] &&
            stageY >= bubbleY &&
            stageY <= bubbleY + this._size[1]
        );
    }
    
    /**
     * 检查鼠标是否在滚动条上
     * @param {number} clientX 鼠标X坐标
     * @param {number} clientY 鼠标Y坐标
     * @return {boolean} 是否在滚动条上
     * @private
     */
    _isMouseOverScrollbar(clientX, clientY) {
        if (!this._scrollbarVisible) return false;
        
        // 获取舞台元素和坐标
        const stageElement = document.querySelector('.stage-canvas-wrapper');
        if (!stageElement) return false;
        
        const stageBounds = stageElement.getBoundingClientRect();
        
        // 转换为舞台坐标
        const stageX = clientX - stageBounds.left;
        const stageY = clientY - stageBounds.top;
        
        // 计算滚动条位置
        const bubbleX = stageBounds.width / 2 - this._size[0] / 2;
        const bubbleY = stageBounds.height / 2 - this._size[1] / 2;
        
        const scrollbarX = bubbleX + this._textAreaSize.width - BubbleStyle.SCROLLBAR.WIDTH - BubbleStyle.SCROLLBAR.MARGIN;
        const scrollbarY = bubbleY + BubbleStyle.PADDING;
        const scrollbarHeight = this._visibleHeight * (this._visibleHeight / this._totalTextHeight);
        
        return (
            stageX >= scrollbarX &&
            stageX <= scrollbarX + BubbleStyle.SCROLLBAR.WIDTH &&
            stageY >= scrollbarY &&
            stageY <= scrollbarY + scrollbarHeight
        );
    }
    
    /**
     * 更新滚动位置
     * @param {number} newScrollY 新的滚动位置
     * @private
     */
    _updateScroll(newScrollY) {
        // 计算最大滚动位置
        const maxScroll = Math.max(0, this._totalTextHeight - this._visibleHeight);
        
        // 限制滚动范围
        const oldScrollY = this._scrollY;
        this._scrollY = Math.max(0, Math.min(newScrollY, maxScroll));
        
        if (oldScrollY !== this._scrollY) {
            console.log('TextBubbleSkin: 滚动位置更新', this._scrollY, '最大滚动位置:', maxScroll);
        }
    }

    /**
     * Dispose of this object. Do not use it after calling this method.
     */
    dispose () {
        if (this._texture) {
            this._renderer.gl.deleteTexture(this._texture);
            this._texture = null;
        }
        
        // 从活动气泡映射中移除
        if (this._currentDrawableId) {
            activeBubbles.delete(this._currentDrawableId);
            this._currentDrawableId = null;
        }
        
        // 移除事件监听
        if (typeof window !== 'undefined' && this._boundEvents) {
            window.removeEventListener('wheel', this._boundEvents.wheel, { capture: true });
            window.removeEventListener('mousemove', this._boundEvents.mousemove, { capture: true });
            window.removeEventListener('mousedown', this._boundEvents.mousedown, { capture: true });
            window.removeEventListener('mouseup', this._boundEvents.mouseup);
            
            console.log('TextBubbleSkin: 事件监听器已移除');
        }
        
        this._canvas = null;
        super.dispose();
    }

    /**
     * @return {Array<number>} the dimensions, in Scratch units, of this skin.
     */
    get size () {
        if (this._textDirty) {
            this._reflowLines();
        }
        return this._size;
    }

    /**
     * Set parameters for this text bubble.
     * @param {!string} type - either "say" or "think".
     * @param {!string} text - the text for the bubble.
     * @param {!boolean} pointsLeft - which side the bubble is pointing.
     */
    setTextBubble (type, text, pointsLeft) {
        console.log('TextBubbleSkin: 设置文本气泡', type, text, pointsLeft);
        this._text = text;
        this._bubbleType = type;
        this._pointsLeft = pointsLeft;

        // Explicitly call _reflowLines() to update text layout,
        // _totalTextHeight, _visibleHeight, and _scrollbarVisible.
        // _reflowLines() also sets this._textDirty = false.
        this._reflowLines();

        // Scroll to the bottom if a scrollbar is present.
        if (this._scrollbarVisible) {
            this._scrollY = Math.max(0, this._totalTextHeight - this._visibleHeight);
        } else {
            // If no scrollbar, ensure scrollY is at the top (0).
            this._scrollY = 0;
        }
        console.log(`TextBubbleSkin: 自动滚动到底部，scrollY: ${this._scrollY}`);

        this._textureDirty = true; // Texture needs to be re-rendered with the new scroll position
        this.emit(Skin.Events.WasAltered);
    }

    /**
     * Re-style the canvas after resizing it. This is necessary to ensure proper text measurement.
     */
    _restyleCanvas () {
        this._canvas.getContext('2d').font = `${BubbleStyle.FONT_SIZE}px ${BubbleStyle.FONT}, sans-serif`;
    }

    /**
     * Update the array of wrapped lines and the text dimensions.
     */
    _reflowLines () {
        const lines = this.textWrapper.wrapText(BubbleStyle.MAX_LINE_WIDTH, this._text);
        
        // 不再截断行数，保留所有行
        this._lines = lines.map(line => ({
            segments: MarkdownParser.parseMarkdownLine(line, {
                baseFontSize: BubbleStyle.FONT_SIZE
            })
        }));

        let longestLineWidth = 0;
        for (const line of this._lines) {
            let lineWidth = 0;
            for (const segment of line.segments) {
                const font = `${segment.bold ? 'bold' : 'normal'} ${BubbleStyle.FONT_SIZE}px ${BubbleStyle.FONT}, sans-serif`;
                this.measurementProvider._ctx.font = font;
                lineWidth += this.measurementProvider.measureText(segment.text);
            }
            longestLineWidth = Math.max(longestLineWidth, lineWidth);
        }

        // 计算文本区域的实际大小
        const actualWidth = Math.max(longestLineWidth, BubbleStyle.MIN_WIDTH) + (BubbleStyle.PADDING * 2);
        
        // 计算文本所需的实际高度，考虑标题的额外垂直空间
        let actualHeight = BubbleStyle.PADDING * 2; // 先加上顶部和底部内边距
        for (let i = 0; i < this._lines.length; i++) {
            // 对于每一行，检查是否有特殊垂直处理
            const line = this._lines[i];
            let lineHeight = BubbleStyle.LINE_HEIGHT;
            
            // 处理标题行需要额外空间的情况
            if (line.segments && line.segments.length > 0) {
                const segment = line.segments[0];
                if (segment.fontSize && segment.fontSize > BubbleStyle.FONT_SIZE) {
                    // 如果是大号字体，适当增加该行高度
                    const fontSizeRatio = segment.fontSize / BubbleStyle.FONT_SIZE;
                    lineHeight = Math.max(lineHeight, BubbleStyle.LINE_HEIGHT * (1 + (fontSizeRatio - 1) * 0.5));
                }
                
                // 应用afterSpacing：如果当前行有afterSpacing属性且不是最后一行，就为下一行增加间距
                if (segment.afterSpacing && i < this._lines.length - 1) {
                    // 将此额外间距记录到行高中，将在当前行绘制完后应用
                    lineHeight += segment.afterSpacing;
                }
            }
            
            actualHeight += lineHeight;
        }

        // 计算文本区域的可见大小（考虑最大宽度和高度限制）
        this._textAreaSize.width = Math.min(actualWidth, BubbleStyle.MAX_WIDTH);
        this._textAreaSize.height = Math.min(actualHeight, BubbleStyle.MAX_HEIGHT);
        
        // 记录总文本高度和可见高度，用于滚动计算
        this._totalTextHeight = actualHeight;
        this._visibleHeight = this._textAreaSize.height;
        
        // 判断是否需要显示滚动条
        this._scrollbarVisible = this._totalTextHeight > this._visibleHeight;

        console.log('TextBubbleSkin: 文本重排', {
            lines: this._lines.length,
            totalHeight: this._totalTextHeight,
            visibleHeight: this._visibleHeight,
            needsScrollbar: this._scrollbarVisible
        });
        
        // 调整大小以适应滚动条
        if (this._scrollbarVisible) {
            this._textAreaSize.width += BubbleStyle.SCROLLBAR.WIDTH + BubbleStyle.SCROLLBAR.MARGIN;
        }

        this._size[0] = this._textAreaSize.width + BubbleStyle.STROKE_WIDTH;
        this._size[1] = this._textAreaSize.height + BubbleStyle.STROKE_WIDTH + BubbleStyle.TAIL_HEIGHT;

        this._textDirty = false;
    }

    /**
     * 绘制滚动条
     * @param {CanvasRenderingContext2D} ctx Canvas上下文
     * @param {number} scrollbarX 滚动条X坐标
     * @param {number} scrollbarY 滚动条Y坐标
     * @param {number} scrollbarHeight 滚动条高度
     * @private
     */
    _drawScrollbar(ctx, scrollbarX, scrollbarY, scrollbarHeight) {
        // 滚动条轨道
        ctx.fillStyle = 'rgba(0, 0, 0, 0.05)';
        ctx.fillRect(
            scrollbarX,
            scrollbarY,
            BubbleStyle.SCROLLBAR.WIDTH,
            scrollbarHeight
        );
        
        // 计算滚动条滑块的高度和位置
        const maxScroll = Math.max(1, this._totalTextHeight - this._visibleHeight);
        const thumbHeight = Math.max(20, scrollbarHeight * (this._visibleHeight / this._totalTextHeight));
        
        // 计算滚动比例，确保当滚动到底部时，滑块也到达底部
        const scrollRatio = this._scrollY / maxScroll;
        const availableTrackHeight = scrollbarHeight - thumbHeight;
        const thumbY = scrollbarY + (scrollRatio * availableTrackHeight);
        
        // 根据状态选择颜色
        let scrollbarColor = BubbleStyle.SCROLLBAR.COLOR;
        if (this._scrollbarActive) {
            scrollbarColor = BubbleStyle.SCROLLBAR.ACTIVE_COLOR;
        } else if (this._scrollbarHover) {
            scrollbarColor = BubbleStyle.SCROLLBAR.HOVER_COLOR;
        }
        
        ctx.fillStyle = scrollbarColor;
        ctx.fillRect(
            scrollbarX,
            thumbY,
            BubbleStyle.SCROLLBAR.WIDTH,
            thumbHeight
        );
    }

    /**
     * Render this text bubble at a certain scale, using the current parameters, to the canvas.
     * @param {number} scale The scale to render the bubble at
     */
    _renderTextBubble (scale) {
        const ctx = this._canvas.getContext('2d');

        if (this._textDirty) {
            this._reflowLines();
        }

        const paddedWidth = this._textAreaSize.width;
        const paddedHeight = this._textAreaSize.height;

        this._canvas.width = Math.ceil(this._size[0] * scale);
        this._canvas.height = Math.ceil(this._size[1] * scale);
        this._restyleCanvas();

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this._canvas.width, this._canvas.height);

        ctx.scale(scale, scale);
        ctx.translate(BubbleStyle.STROKE_WIDTH * 0.5, BubbleStyle.STROKE_WIDTH * 0.5);

        ctx.save();
        if (this._pointsLeft) {
            ctx.scale(-1, 1);
            ctx.translate(-paddedWidth, 0);
        }

        ctx.beginPath();
        ctx.moveTo(BubbleStyle.CORNER_RADIUS, paddedHeight);
        ctx.arcTo(0, paddedHeight, 0, paddedHeight - BubbleStyle.CORNER_RADIUS, BubbleStyle.CORNER_RADIUS);
        ctx.arcTo(0, 0, BubbleStyle.CORNER_RADIUS, 0, BubbleStyle.CORNER_RADIUS);
        ctx.arcTo(paddedWidth, 0, paddedWidth, BubbleStyle.CORNER_RADIUS, BubbleStyle.CORNER_RADIUS);
        ctx.arcTo(paddedWidth, paddedHeight, paddedWidth - BubbleStyle.CORNER_RADIUS, paddedHeight, BubbleStyle.CORNER_RADIUS);

        ctx.save();
        ctx.translate(paddedWidth - BubbleStyle.CORNER_RADIUS, paddedHeight);

        if (this._bubbleType === 'say') {
            const tailSize = BubbleStyle.TAIL_HEIGHT;
            
            ctx.lineTo(-tailSize * 0.5, 0);
            
            ctx.bezierCurveTo(
                -tailSize * 0.5, tailSize * 0.25,
                -tailSize * 0.4, tailSize * 0.5,
                -tailSize * 0.2, tailSize * 0.8
            );
            
            ctx.bezierCurveTo(
                -tailSize * 0.1, tailSize * 0.5,
                -tailSize * 0.1, tailSize * 0.25,
                0, 0
            );

            ctx.closePath();
        } else {
            ctx.arc(-16, 0, 4, 0, Math.PI);
            ctx.closePath();

            ctx.moveTo(-7, 7.25);
            ctx.arc(-9.25, 7.25, 2.25, 0, Math.PI * 2);

            ctx.moveTo(0, 9.5);
            ctx.arc(-1.5, 9.5, 1.5, 0, Math.PI * 2);
        }

        ctx.restore();

        ctx.fillStyle = BubbleStyle.COLORS.BUBBLE_FILL;
        ctx.strokeStyle = BubbleStyle.COLORS.BUBBLE_STROKE;
        ctx.lineWidth = BubbleStyle.STROKE_WIDTH;

        ctx.stroke();
        ctx.fill();

        ctx.restore();

        // 创建剪切区域以限制文本在气泡内
        ctx.save();
        ctx.beginPath();
        ctx.rect(
            BubbleStyle.PADDING, 
            BubbleStyle.PADDING, 
            this._textAreaSize.width - (this._scrollbarVisible ? BubbleStyle.SCROLLBAR.WIDTH + BubbleStyle.SCROLLBAR.MARGIN : 0) - BubbleStyle.PADDING * 2, 
            this._visibleHeight - BubbleStyle.PADDING * 2
        );
        ctx.clip();

        // 应用滚动偏移
        ctx.translate(0, -this._scrollY);

        ctx.fillStyle = BubbleStyle.COLORS.TEXT_FILL;
        
        // 跟踪实际的Y位置，考虑各种行高调整
        let currentY = BubbleStyle.PADDING;
        
        for (let lineNumber = 0; lineNumber < this._lines.length; lineNumber++) {
            const line = this._lines[lineNumber];
            
            // 计算这一行的基线位置
            currentY += (BubbleStyle.FONT_HEIGHT_RATIO * BubbleStyle.FONT_SIZE);
            
            let x = BubbleStyle.PADDING;
            
            if (line.segments) {
                for (const segment of line.segments) {
                    // 设置字体样式
                    let fontStyle = 'normal '; // Default to normal
                    if (segment.italic) fontStyle += 'italic ';
                    if (segment.bold) fontStyle = 'bold ' + (segment.italic ? 'italic ' : '');

                    const fontSize = segment.fontSize || BubbleStyle.FONT_SIZE;
                    ctx.font = `${fontStyle}${fontSize}px ${BubbleStyle.FONT}, sans-serif`;
 
                    // 应用垂直偏移（如果有），适用于标题等大号文本
                    const verticalOffset = segment.verticalOffset || 0;
                    const adjustedY = currentY + verticalOffset;

                    // 特殊样式
                    if (segment.code) {
                        ctx.fillStyle = '#f0f0f0';  // 代码背景色
                        const metrics = ctx.measureText(segment.text);
                        ctx.fillRect(x - 2, adjustedY - fontSize + 2, metrics.width + 4, fontSize + 2);
                        ctx.fillStyle = '#333';     // 代码文本色
                    } else {
                        ctx.fillStyle = segment.link ? '#0366d6' : BubbleStyle.COLORS.TEXT_FILL;
                    }

                    ctx.fillText(segment.text, x, adjustedY);
                    
                    // 如果是链接，添加下划线
                    if (segment.link) {
                        const metrics = ctx.measureText(segment.text);
                        ctx.beginPath();
                        ctx.moveTo(x, adjustedY + 2);
                        ctx.lineTo(x + metrics.width, adjustedY + 2);
                        ctx.strokeStyle = '#0366d6';
                        ctx.lineWidth = 1;
                        ctx.stroke();
                    }

                    x += ctx.measureText(segment.text).width;
                }
                
                // 检查标题后的额外间距
                if (line.segments[0] && line.segments[0].afterSpacing && lineNumber < this._lines.length - 1) {
                    // 为下一行添加额外间距
                    currentY += line.segments[0].afterSpacing;
                }
            } else {
                ctx.font = `normal ${BubbleStyle.FONT_SIZE}px ${BubbleStyle.FONT}, sans-serif`; // Use normal font weight
                ctx.fillText(line, x, currentY);
            }
            
            // 为下一行准备Y位置
            currentY += BubbleStyle.LINE_HEIGHT - (BubbleStyle.FONT_HEIGHT_RATIO * BubbleStyle.FONT_SIZE);
        }
        
        ctx.restore(); // 恢复剪切区域
        
        // 绘制滚动条
        if (this._scrollbarVisible) {
            const scrollbarX = this._textAreaSize.width - BubbleStyle.SCROLLBAR.WIDTH - BubbleStyle.SCROLLBAR.MARGIN;
            const scrollbarY = BubbleStyle.PADDING;
            const scrollbarHeight = this._visibleHeight - BubbleStyle.PADDING * 2;
            
            this._drawScrollbar(ctx, scrollbarX, scrollbarY, scrollbarHeight);
        }

        this._renderedScale = scale;
    }

    updateSilhouette (scale = [100, 100]) {
        this.getTexture(scale);
    }

    /**
     * @param {Array<number>} scale - The scaling factors to be used, each in the [0,100] range.
     * @return {WebGLTexture} The GL texture representation of this skin when drawing at the given scale.
     */
    getTexture (scale) {
        const scaleMax = scale ? Math.max(Math.abs(scale[0]), Math.abs(scale[1])) : 100;
        const requestedScale = scaleMax / 100;

        if (this._textureDirty || this._renderedScale !== requestedScale) {
            this._renderTextBubble(requestedScale);
            this._textureDirty = false;

            const context = this._canvas.getContext('2d');
            const textureData = context.getImageData(0, 0, this._canvas.width, this._canvas.height);

            const gl = this._renderer.gl;

            if (this._texture === null) {
                const textureOptions = {
                    auto: false,
                    wrap: gl.CLAMP_TO_EDGE,
                    zIndex: BubbleStyle.Z_INDEX
                };

                this._texture = twgl.createTexture(gl, textureOptions);
            }

            this._setTexture(textureData);
        }

        return this._texture;
    }
}

module.exports = TextBubbleSkin;
